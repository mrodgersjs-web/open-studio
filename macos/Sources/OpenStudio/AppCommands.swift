import SwiftUI
import AppKit
import OpenStudioCore

struct AppCommands: Commands {
    let model: BrowserModel

    var body: some Commands {
        // Single window app: drop File > New.
        CommandGroup(replacing: .newItem) {}

        CommandGroup(after: .newItem) {
            Button("Show Downloads in Finder") { model.showDownloadsInFinder() }
                .keyboardShortcut("d", modifiers: [.command, .shift])
        }

        CommandGroup(replacing: .toolbar) {
            Button("Reload") { model.reload() }
                .keyboardShortcut("r", modifiers: .command)
            Button("Reload From Origin") { model.reloadFromOrigin() }
                .keyboardShortcut("r", modifiers: [.command, .shift])
            Divider()
            Button("Back") { model.goBack() }
                .keyboardShortcut("[", modifiers: .command)
            Button("Forward") { model.goForward() }
                .keyboardShortcut("]", modifiers: .command)
            Divider()
            Button("Actual Size") { model.resetZoom() }
                .keyboardShortcut("0", modifiers: .command)
            Button("Zoom In") { model.zoomIn() }
                .keyboardShortcut("+", modifiers: .command)
            Button("Zoom Out") { model.zoomOut() }
                .keyboardShortcut("-", modifiers: .command)
        }

        CommandMenu("Go") {
            ForEach(StudioRoute.allCases, id: \.self) { route in
                Button(route.title) { model.go(route) }
                    .keyboardShortcut(KeyEquivalent(route.shortcutKey), modifiers: .command)
            }
        }

        CommandGroup(replacing: .help) {
            Button("OpenStudio on GitHub") { NSWorkspace.shared.open(ServerURL.repoURL) }
        }
    }
}
