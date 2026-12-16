import SwiftUI
import AppKit
import OpenStudioCore

@main
struct OpenStudioApp: App {
    @NSApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate
    @State private var model = BrowserModel()

    var body: some Scene {
        Window("OpenStudio", id: "main") {
            MainView(model: model)
                .frame(minWidth: 1100, minHeight: 720)
                .background(WindowConfigurator())
                .onAppear { appDelegate.model = model }
        }
        .windowStyle(.hiddenTitleBar)
        .defaultSize(width: 1280, height: 820)
        .commands { AppCommands(model: model) }

        Settings {
            SettingsView(model: model)
        }
    }
}

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate {
    var model: BrowserModel?

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.setActivationPolicy(.regular)
        NSApp.activate()
        SelfSnapshot.scheduleIfRequested()
    }
}

/// Configures the hosting NSWindow: dark unified title bar, frame autosave, min size.
struct WindowConfigurator: NSViewRepresentable {
    func makeNSView(context: Context) -> NSView {
        let view = NSView()
        DispatchQueue.main.async { [weak view] in
            guard let window = view?.window else { return }
            WindowConfigurator.configure(window)
        }
        return view
    }

    func updateNSView(_ nsView: NSView, context: Context) {}

    @MainActor static func configure(_ window: NSWindow) {
        window.titleVisibility = .hidden
        window.titlebarAppearsTransparent = true
        window.styleMask.insert(.fullSizeContentView)
        window.appearance = NSAppearance(named: .darkAqua)
        window.backgroundColor = NSColor(srgbRed: 0.04, green: 0.04, blue: 0.04, alpha: 1)
        window.contentMinSize = NSSize(width: 1100, height: 720)
        window.collectionBehavior.insert(.fullScreenPrimary)
        window.isRestorable = true
        window.setFrameAutosaveName("OpenStudioMainWindow")
        if window.frame.width < 1100 || window.frame.height < 720 {
            window.setContentSize(NSSize(width: 1280, height: 820))
        }
    }
}
