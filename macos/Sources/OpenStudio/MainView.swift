import SwiftUI
import WebKit
import AppKit

struct MainView: View {
    let model: BrowserModel

    var body: some View {
        ZStack(alignment: .top) {
            Color(red: 0.04, green: 0.04, blue: 0.04).ignoresSafeArea()

            WebViewHost(webView: model.webView)
                .onAppear { model.startIfNeeded() }
                // The page stays below the title bar so the toolbar never covers its navigation.
                .ignoresSafeArea(.container, edges: [.horizontal, .bottom])
                .opacity(isFailed ? 0 : 1)

            if isFailed, case .failed(let title, let detail, let url) = model.state {
                ErrorStateView(
                    title: title, detail: detail, url: url,
                    countdown: model.retryCountdown,
                    retry: { model.retryNow() })
                    .transition(.opacity)
            }

            if model.state == .loading, model.progress < 1 {
                ProgressView(value: model.progress)
                    .progressViewStyle(.linear)
                    .tint(Color(red: 0.824, green: 1.0, blue: 0.196))
                    .frame(height: 2)
                    .allowsHitTesting(false)
            }
        }
        .toolbar {
            ToolbarItemGroup(placement: .navigation) {
                Button { model.goBack() } label: { Image(systemName: "chevron.left") }
                    .disabled(!model.canGoBack).help("Back")
                Button { model.goForward() } label: { Image(systemName: "chevron.right") }
                    .disabled(!model.canGoForward).help("Forward")
            }
            ToolbarItemGroup(placement: .primaryAction) {
                Button { model.reload() } label: { Image(systemName: "arrow.clockwise") }
                    .help("Reload")
                Button { model.showDownloadsInFinder() } label: { Image(systemName: "arrow.down.circle") }
                    .help("Show Downloads in Finder")
            }
        }
        .toolbarBackground(.hidden, for: .windowToolbar)
        .toolbarColorScheme(.dark, for: .windowToolbar)
        .preferredColorScheme(.dark)
        .animation(.easeInOut(duration: 0.15), value: isFailed)
    }

    private var isFailed: Bool {
        if case .failed = model.state { return true }
        return false
    }
}

/// Native error state shown instead of a blank web view.
struct ErrorStateView: View {
    let title: String
    let detail: String
    let url: String
    let countdown: Int
    let retry: () -> Void
    @Environment(\.openSettings) private var openSettings

    var body: some View {
        VStack(spacing: 14) {
            Image(systemName: "bolt.horizontal.circle")
                .font(.system(size: 44, weight: .light))
                .foregroundStyle(Color(red: 0.824, green: 1.0, blue: 0.196))
            Text(title).font(.title2.weight(.semibold))
            VStack(spacing: 4) {
                Text(url).font(.callout.monospaced()).textSelection(.enabled)
                Text(detail).font(.callout).foregroundStyle(.secondary)
            }
            .multilineTextAlignment(.center)
            if countdown > 0 {
                Text("Retrying in \(countdown) s")
                    .font(.footnote).foregroundStyle(.secondary).monospacedDigit()
            } else {
                Text("Retrying…").font(.footnote).foregroundStyle(.secondary)
            }
            HStack(spacing: 10) {
                Button("Retry", action: retry)
                    .keyboardShortcut(.defaultAction)
                Button("Open Settings") { openSettings() }
            }
            .padding(.top, 4)
        }
        .padding(32)
        .frame(maxWidth: 520)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Color(red: 0.04, green: 0.04, blue: 0.04))
        .accessibilityElement(children: .contain)
    }
}

/// Hosts the model-owned WKWebView and lets files be dropped onto it.
struct WebViewHost: NSViewRepresentable {
    let webView: WKWebView

    func makeNSView(context: Context) -> WKWebView { webView }
    func updateNSView(_ nsView: WKWebView, context: Context) {}
}
