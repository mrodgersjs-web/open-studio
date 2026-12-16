import SwiftUI
import OpenStudioCore

struct SettingsView: View {
    let model: BrowserModel
    @AppStorage(ServerURL.defaultsKey) private var stored: String = ServerURL.defaultString
    @State private var draft: String = ""
    @State private var test: TestState = .idle
    @State private var validation: String?

    enum TestState: Equatable {
        case idle, testing
        case reachable(ms: Int, status: Int)
        case unreachable(String)
    }

    var body: some View {
        Form {
            Section("Server") {
                TextField("Server URL", text: $draft, prompt: Text(ServerURL.defaultString))
                    .textFieldStyle(.roundedBorder)
                    .autocorrectionDisabled()
                    .onSubmit(save)
                if let validation {
                    Text(validation).font(.footnote).foregroundStyle(.red)
                }
                HStack {
                    Button("Test connection", action: runTest)
                        .disabled(test == .testing)
                    resultView
                    Spacer()
                }
                HStack {
                    Button("Reset to default") {
                        draft = ServerURL.defaultString
                        save()
                    }
                    Spacer()
                    Button("Save", action: save)
                        .keyboardShortcut(.defaultAction)
                        .disabled(draft == stored)
                }
            }
            Section("Downloads") {
                LabeledContent("Saved to") {
                    Text("~/Movies/OpenStudio").font(.callout.monospaced())
                }
                Button("Show Downloads in Finder") { model.showDownloadsInFinder() }
            }
        }
        .formStyle(.grouped)
        .frame(width: 520, height: 330)
        .onAppear { draft = stored }
    }

    @ViewBuilder private var resultView: some View {
        switch test {
        case .idle: EmptyView()
        case .testing: ProgressView().controlSize(.small)
        case .reachable(let ms, let status):
            Label("Reachable, \(ms) ms (HTTP \(status))", systemImage: "checkmark.circle.fill")
                .foregroundStyle(.green).font(.callout)
        case .unreachable(let why):
            Label("Unreachable: \(why)", systemImage: "xmark.octagon.fill")
                .foregroundStyle(.red).font(.callout).lineLimit(2)
        }
    }

    private func save() {
        switch ServerURL.normalize(draft) {
        case .success(let url):
            validation = nil
            draft = url.absoluteString
            stored = url.absoluteString
        case .failure(let err):
            validation = ServerURL.message(for: err)
        }
    }

    private func runTest() {
        switch ServerURL.normalize(draft) {
        case .failure(let err):
            validation = ServerURL.message(for: err)
            test = .idle
        case .success(let url):
            validation = nil
            test = .testing
            Task {
                let result = await ConnectionTester.probe(url)
                test = result
            }
        }
    }
}

enum ConnectionTester {
    static func probe(_ url: URL) async -> SettingsView.TestState {
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 6)
        request.httpMethod = "GET"
        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = 6
        config.timeoutIntervalForResource = 8
        let session = URLSession(configuration: config)
        let start = ContinuousClock.now
        do {
            let (_, response) = try await session.data(for: request)
            let elapsed = ContinuousClock.now - start
            let ms = Int(elapsed.components.seconds * 1000 + elapsed.components.attoseconds / 1_000_000_000_000_000)
            let status = (response as? HTTPURLResponse)?.statusCode ?? 0
            return status >= 500
                ? .unreachable("server error HTTP \(status) after \(ms) ms")
                : .reachable(ms: ms, status: status)
        } catch {
            return .unreachable((error as NSError).localizedDescription)
        }
    }
}
