import AppKit
import SwiftUI

/// Debug/QA aid: when OPENSTUDIO_SNAPSHOT=<path.png> is set, the app renders its own main
/// window to that PNG after a delay, then keeps running. Needed because screencapture is
/// blocked in sandboxed/SSH sessions. Does nothing in normal use.
@MainActor
enum SelfSnapshot {
    static func scheduleIfRequested() {
        guard let path = ProcessInfo.processInfo.environment["OPENSTUDIO_SNAPSHOT"], !path.isEmpty else { return }
        let delay = Double(ProcessInfo.processInfo.environment["OPENSTUDIO_SNAPSHOT_DELAY"] ?? "") ?? 5
        DispatchQueue.main.asyncAfter(deadline: .now() + delay) {
            guard let window = NSApp.windows.first(where: { $0.isVisible && $0.contentView != nil }),
                  let view = window.contentView?.superview ?? window.contentView else {
                FileHandle.standardError.write(Data("SNAPSHOT no window\n".utf8)); return
            }
            let bounds = view.bounds
            guard let rep = view.bitmapImageRepForCachingDisplay(in: bounds) else { return }
            view.cacheDisplay(in: bounds, to: rep)
            if let png = rep.representation(using: .png, properties: [:]) {
                try? png.write(to: URL(fileURLWithPath: path))
                FileHandle.standardError.write(Data("SNAPSHOT wrote \(path) \(Int(bounds.width))x\(Int(bounds.height))\n".utf8))
            }
        }
    }
}
