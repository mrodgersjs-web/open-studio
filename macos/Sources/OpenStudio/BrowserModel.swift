import SwiftUI
import WebKit
import Observation
import OpenStudioCore

enum LoadState: Equatable {
    case idle
    case loading
    case loaded
    case failed(title: String, detail: String, url: String)
}

/// Owns the single WKWebView and everything the UI needs to know about it.
@MainActor
@Observable
final class BrowserModel {
    private(set) var state: LoadState = .idle {
        didSet { if ProcessInfo.processInfo.environment["OPENSTUDIO_SNAPSHOT"] != nil { FileHandle.standardError.write(Data("STATE \(state)\n".utf8)) } }
    }
    private(set) var canGoBack = false
    private(set) var canGoForward = false
    private(set) var progress: Double = 0
    private(set) var downloads = DownloadManager()
    private(set) var retryCountdown = 0

    let webView: WKWebView
    private let coordinator = WebCoordinator()
    @ObservationIgnored private var retryTask: Task<Void, Never>?
    @ObservationIgnored private var watchdog: Task<Void, Never>?
    @ObservationIgnored private var observers: [NSKeyValueObservation] = []
    @ObservationIgnored private var defaultsObserver: NSObjectProtocol?
    @ObservationIgnored private var currentBase: URL

    static let retryInterval = 5

    var serverURL: URL { currentBase }

    init() {
        let config = WKWebViewConfiguration()
        config.mediaTypesRequiringUserActionForPlayback = []
        config.allowsAirPlayForMediaPlayback = true
        config.preferences.isElementFullscreenEnabled = true
        config.preferences.javaScriptCanOpenWindowsAutomatically = false
        config.defaultWebpagePreferences.allowsContentJavaScript = true
        config.websiteDataStore = .default()
        let wv = WKWebView(frame: .zero, configuration: config)
        wv.isInspectable = true
        wv.allowsBackForwardNavigationGestures = true
        wv.allowsMagnification = true
        wv.underPageBackgroundColor = NSColor(srgbRed: 0.04, green: 0.04, blue: 0.04, alpha: 1)
        wv.setValue(false, forKey: "drawsBackground")
        self.webView = wv
        self.currentBase = ServerURL.resolved(UserDefaults.standard.string(forKey: ServerURL.defaultsKey))

        coordinator.model = self
        BlobDownloadBridge.install(in: config.userContentController, handler: coordinator)
        wv.navigationDelegate = coordinator
        wv.uiDelegate = coordinator

        // WKWebView posts KVO on the main thread, so assumeIsolated is sound here.
        observers.append(wv.observe(\.estimatedProgress, options: [.new]) { [weak self] view, _ in
            MainActor.assumeIsolated { self?.progress = view.estimatedProgress }
        })
        observers.append(wv.observe(\.canGoBack, options: [.new]) { [weak self] view, _ in
            MainActor.assumeIsolated { self?.canGoBack = view.canGoBack }
        })
        observers.append(wv.observe(\.canGoForward, options: [.new]) { [weak self] view, _ in
            MainActor.assumeIsolated { self?.canGoForward = view.canGoForward }
        })

        defaultsObserver = NotificationCenter.default.addObserver(
            forName: UserDefaults.didChangeNotification, object: nil, queue: .main
        ) { [weak self] _ in
            Task { @MainActor in self?.serverSettingMayHaveChanged() }
        }

        // First load happens once the view is attached (see WebViewHost), not here.
    }

    @ObservationIgnored private var didInitialLoad = false

    /// Called when the web view is attached to a window.
    func startIfNeeded() {
        guard !didInitialLoad else { return }
        didInitialLoad = true
        loadHome()
    }

    // MARK: Navigation

    func loadHome() { go(.home) }

    func go(_ route: StudioRoute) {
        let url = ServerURL.url(base: currentBase, path: route.path)
        state = .loading
        armWatchdog()
        preflight(url)
    }

    /// Quick native reachability probe. WebKit may not report a refused connection promptly,
    /// so an unreachable server is surfaced here and the web view only loads when it answers.
    private func preflight(_ url: URL) {
        let base = currentBase
        Task { [weak self] in
            let outcome = await TCPProbe.probe(base)
            guard let self, self.currentBase == base else { return }
            switch outcome {
            case .unreachable(let why):
                self.watchdog?.cancel()
                self.state = .failed(title: "Can't reach the OpenStudio server", detail: why, url: base.absoluteString)
                self.scheduleAutoRetry()
            default:
                self.webView.load(URLRequest(url: url, cachePolicy: .useProtocolCachePolicy, timeoutInterval: 15))
            }
        }
    }

    /// If neither a finish nor a failure arrives, show the error state instead of a blank view.
    private func armWatchdog() {
        watchdog?.cancel()
        watchdog = Task { [weak self] in
            try? await Task.sleep(for: .seconds(20))
            guard let self, !Task.isCancelled, self.state == .loading else { return }
            self.state = .failed(title: "The server took too long to respond",
                                 detail: "No response within 20 seconds.",
                                 url: self.currentBase.absoluteString)
            self.webView.stopLoading()
            self.scheduleAutoRetry()
        }
    }

    func reload() {
        if case .failed = state { retryNow(); return }
        if webView.url == nil { loadHome() } else { webView.reload() }
    }

    func reloadFromOrigin() {
        if webView.url == nil { loadHome() } else { webView.reloadFromOrigin() }
    }

    func goBack() { webView.goBack() }
    func goForward() { webView.goForward() }
    func zoomIn() { webView.pageZoom = min(webView.pageZoom + 0.1, 3.0) }
    func zoomOut() { webView.pageZoom = max(webView.pageZoom - 0.1, 0.5) }
    func resetZoom() { webView.pageZoom = 1.0 }

    func showDownloadsInFinder() { downloads.showInFinder() }

    func retryNow() {
        retryTask?.cancel()
        retryCountdown = 0
        if let url = webView.url, url.scheme != "about", url.host == currentBase.host, url.port == currentBase.port {
            state = .loading
            armWatchdog()
            preflight(url)
        } else {
            loadHome()
        }
    }

    private func serverSettingMayHaveChanged() {
        let new = ServerURL.resolved(UserDefaults.standard.string(forKey: ServerURL.defaultsKey))
        guard new != currentBase else { return }
        currentBase = new
        retryTask?.cancel()
        loadHome()
    }

    // MARK: Coordinator callbacks

    fileprivate func didStart() {
        if case .failed = state { return }
        state = .loading
    }

    fileprivate func didFinish() {
        watchdog?.cancel()
        retryTask?.cancel()
        retryCountdown = 0
        state = .loaded
    }

    fileprivate func didFail(_ error: Error, url: URL?) {
        let ns = error as NSError
        // Cancelled loads happen on redirects/new navigations; not errors.
        if ns.domain == NSURLErrorDomain && ns.code == NSURLErrorCancelled { return }
        // "Frame load interrupted" is a download or policy hand-off, not a failure.
        if ns.domain == "WebKitErrorDomain" && ns.code == 102 { return }
        let title: String
        switch (ns.domain, ns.code) {
        case (NSURLErrorDomain, NSURLErrorTimedOut): title = "The server took too long to respond"
        case (NSURLErrorDomain, NSURLErrorCannotConnectToHost): title = "The server refused the connection"
        case (NSURLErrorDomain, NSURLErrorNotConnectedToInternet): title = "No network connection"
        case (NSURLErrorDomain, NSURLErrorCannotFindHost): title = "The server address could not be found"
        default: title = "Could not load OpenStudio"
        }
        watchdog?.cancel()
        state = .failed(title: title, detail: ns.localizedDescription, url: (url ?? currentBase).absoluteString)
        scheduleAutoRetry()
    }

    fileprivate func didFailHTTP(status: Int, url: URL?) {
        state = .failed(
            title: "The server answered with an error",
            detail: "HTTP \(status) \(HTTPURLResponse.localizedString(forStatusCode: status))",
            url: (url ?? currentBase).absoluteString)
        scheduleAutoRetry()
    }

    private func scheduleAutoRetry() {
        retryTask?.cancel()
        retryCountdown = Self.retryInterval
        retryTask = Task { [weak self] in
            while let self, !Task.isCancelled, self.retryCountdown > 0 {
                try? await Task.sleep(for: .seconds(1))
                if Task.isCancelled { return }
                self.retryCountdown -= 1
            }
            guard let self, !Task.isCancelled else { return }
            self.retryNow()
        }
    }

    fileprivate func decide(_ url: URL, isMainFrame: Bool) -> LinkPolicy.Decision {
        LinkPolicy.decide(url: url, base: currentBase, isMainFrame: isMainFrame)
    }
}

// MARK: - WKNavigationDelegate / WKUIDelegate / WKDownloadDelegate

@MainActor
final class WebCoordinator: NSObject, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate, WKScriptMessageHandler {
    weak var model: BrowserModel?

    // Navigation policy

    func webView(_ webView: WKWebView,
                 decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping @MainActor @Sendable (WKNavigationActionPolicy) -> Void) {
        guard let url = navigationAction.request.url, let model else { decisionHandler(.allow); return }
        if navigationAction.shouldPerformDownload { decisionHandler(.download); return }
        // Links with ?download query hint at a file response; the response policy handles the rest.
        let isMain = navigationAction.targetFrame?.isMainFrame ?? true
        switch model.decide(url, isMainFrame: isMain) {
        case .allowInApp:
            decisionHandler(.allow)
        case .openExternally:
            // Only user-initiated or scripted top-level hops leave the app.
            NSWorkspace.shared.open(url)
            decisionHandler(.cancel)
        }
    }

    func webView(_ webView: WKWebView,
                 decidePolicyFor navigationResponse: WKNavigationResponse,
                 decisionHandler: @escaping @MainActor @Sendable (WKNavigationResponsePolicy) -> Void) {
        if let http = navigationResponse.response as? HTTPURLResponse {
            let disposition = http.value(forHTTPHeaderField: "Content-Disposition")?.lowercased() ?? ""
            if disposition.hasPrefix("attachment") { decisionHandler(.download); return }
            if navigationResponse.isForMainFrame, http.statusCode >= 500 {
                model?.didFailHTTP(status: http.statusCode, url: http.url)
                decisionHandler(.cancel)
                return
            }
        }
        if !navigationResponse.canShowMIMEType { decisionHandler(.download); return }
        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = self
    }

    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
        download.delegate = self
    }

    // Load lifecycle

    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        model?.didStart()
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        // about:blank finishes come from the empty initial document, not a real page.
        guard let url = webView.url, url.scheme != "about" else { return }
        model?.didFinish()
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        model?.didFail(error, url: webView.url)
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        model?.didFail(error, url: (error as NSError).userInfo[NSURLErrorFailingURLErrorKey] as? URL ?? webView.url)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        webView.reload()
    }

    // target=_blank / window.open

    func webView(_ webView: WKWebView,
                 createWebViewWith configuration: WKWebViewConfiguration,
                 for navigationAction: WKNavigationAction,
                 windowFeatures: WKWindowFeatures) -> WKWebView? {
        guard let url = navigationAction.request.url, let model else { return nil }
        switch model.decide(url, isMainFrame: true) {
        case .allowInApp: webView.load(navigationAction.request)
        case .openExternally: NSWorkspace.shared.open(url)
        }
        return nil
    }

    // JS dialogs

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo,
                 completionHandler: @escaping @MainActor @Sendable () -> Void) {
        let alert = makeAlert(message: message, frame: frame)
        alert.addButton(withTitle: "OK")
        present(alert, in: webView) { _ in completionHandler() }
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo,
                 completionHandler: @escaping @MainActor @Sendable (Bool) -> Void) {
        let alert = makeAlert(message: message, frame: frame)
        alert.addButton(withTitle: "OK")
        alert.addButton(withTitle: "Cancel")
        present(alert, in: webView) { completionHandler($0 == .alertFirstButtonReturn) }
    }

    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String,
                 defaultText: String?, initiatedByFrame frame: WKFrameInfo,
                 completionHandler: @escaping @MainActor @Sendable (String?) -> Void) {
        let alert = makeAlert(message: prompt, frame: frame)
        alert.addButton(withTitle: "OK")
        alert.addButton(withTitle: "Cancel")
        let field = NSTextField(frame: NSRect(x: 0, y: 0, width: 280, height: 24))
        field.stringValue = defaultText ?? ""
        alert.accessoryView = field
        alert.window.initialFirstResponder = field
        present(alert, in: webView) { completionHandler($0 == .alertFirstButtonReturn ? field.stringValue : nil) }
    }

    private func makeAlert(message: String, frame: WKFrameInfo) -> NSAlert {
        let alert = NSAlert()
        alert.messageText = frame.request.url?.host ?? "OpenStudio"
        alert.informativeText = message
        alert.alertStyle = .informational
        return alert
    }

    private func present(_ alert: NSAlert, in webView: WKWebView,
                         completion: @escaping @MainActor (NSApplication.ModalResponse) -> Void) {
        if let window = webView.window {
            alert.beginSheetModal(for: window) { response in
                Task { @MainActor in completion(response) }
            }
        } else {
            completion(alert.runModal())
        }
    }

    // File inputs

    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
                 initiatedByFrame frame: WKFrameInfo,
                 completionHandler: @escaping @MainActor @Sendable ([URL]?) -> Void) {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.canChooseDirectories = parameters.allowsDirectories
        panel.canChooseFiles = true
        panel.prompt = "Choose"
        if let window = webView.window {
            panel.beginSheetModal(for: window) { response in
                let urls = response == .OK ? panel.urls : nil
                Task { @MainActor in completionHandler(urls) }
            }
        } else {
            completionHandler(panel.runModal() == .OK ? panel.urls : nil)
        }
    }

    // Camera / microphone: allow for the configured server only.

    func webView(_ webView: WKWebView,
                 requestMediaCapturePermissionFor origin: WKSecurityOrigin,
                 initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType,
                 decisionHandler: @escaping @MainActor @Sendable (WKPermissionDecision) -> Void) {
        decisionHandler(.prompt)
    }

    // Blob / data URL downloads posted by BlobDownloadBridge

    func userContentController(_ userContentController: WKUserContentController,
                               didReceive message: WKScriptMessage) {
        guard message.name == BlobDownloadBridge.handlerName,
              let body = message.body as? [String: Any], let model else { return }
        if let error = body["error"] as? String {
            model.downloads.saveFailed(error)
            return
        }
        guard let b64 = body["data"] as? String, let data = Data(base64Encoded: b64) else { return }
        model.downloads.saveBlob(data, suggested: body["name"] as? String, mimeType: body["mime"] as? String)
    }

    // Downloads

    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse,
                  suggestedFilename: String,
                  completionHandler: @escaping @MainActor @Sendable (URL?) -> Void) {
        guard let model else { completionHandler(nil); return }
        let url = model.downloads.destination(
            suggested: suggestedFilename, sourceURL: response.url, mimeType: response.mimeType)
        model.downloads.began(download, at: url)
        completionHandler(url)
    }

    func downloadDidFinish(_ download: WKDownload) {
        model?.downloads.finished(download)
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        model?.downloads.failed(download, error: error)
    }
}
