import AppKit
import WebKit
import Observation
@preconcurrency import UserNotifications
import OpenStudioCore

/// Saves downloads into ~/Movies/OpenStudio and tells the user when they finish.
@MainActor
@Observable
final class DownloadManager {
    struct Item: Identifiable, Equatable {
        let id = UUID()
        let url: URL
        var done = false
        var failed: String?
    }

    private(set) var items: [Item] = []
    @ObservationIgnored private var byDownload: [ObjectIdentifier: UUID] = [:]

    static var directory: URL {
        FileManager.default.urls(for: .moviesDirectory, in: .userDomainMask).first!
            .appendingPathComponent("OpenStudio", isDirectory: true)
    }

    func ensureDirectory() {
        try? FileManager.default.createDirectory(at: Self.directory, withIntermediateDirectories: true)
    }

    /// Picks a unique destination for a web view download.
    func destination(suggested: String, sourceURL: URL?, mimeType: String?) -> URL {
        ensureDirectory()
        let name = DownloadNaming.chooseName(suggested: suggested, url: sourceURL, mimeType: mimeType)
        let dir = Self.directory
        let unique = DownloadNaming.uniqueName(name) { candidate in
            FileManager.default.fileExists(atPath: dir.appendingPathComponent(candidate).path)
        }
        return dir.appendingPathComponent(unique)
    }

    func began(_ download: WKDownload, at url: URL) {
        let item = Item(url: url)
        items.append(item)
        byDownload[ObjectIdentifier(download)] = item.id
        requestNotificationPermissionIfNeeded()
    }

    func finished(_ download: WKDownload) {
        guard let id = byDownload.removeValue(forKey: ObjectIdentifier(download)),
              let idx = items.firstIndex(where: { $0.id == id }) else { return }
        items[idx].done = true
        let url = items[idx].url
        notify(title: "Download finished", body: url.lastPathComponent)
    }

    func failed(_ download: WKDownload, error: Error) {
        guard let id = byDownload.removeValue(forKey: ObjectIdentifier(download)),
              let idx = items.firstIndex(where: { $0.id == id }) else { return }
        items[idx].failed = error.localizedDescription
        notify(title: "Download failed", body: error.localizedDescription)
    }

    /// Writes bytes handed over by the blob bridge.
    func saveBlob(_ data: Data, suggested: String?, mimeType: String?) {
        let url = destination(suggested: suggested ?? "", sourceURL: nil, mimeType: mimeType)
        requestNotificationPermissionIfNeeded()
        do {
            try data.write(to: url, options: .atomic)
            var item = Item(url: url)
            item.done = true
            items.append(item)
            notify(title: "Download finished", body: url.lastPathComponent)
        } catch {
            notify(title: "Download failed", body: error.localizedDescription)
        }
    }

    func saveFailed(_ reason: String) {
        notify(title: "Download failed", body: reason)
    }

    func showInFinder() {
        ensureDirectory()
        if let last = items.last(where: { $0.done }),
           FileManager.default.fileExists(atPath: last.url.path) {
            NSWorkspace.shared.activateFileViewerSelecting([last.url])
        } else {
            NSWorkspace.shared.open(Self.directory)
        }
    }

    // MARK: Notifications (lazy permission, denial tolerated)

    private static var canNotify: Bool {
        Bundle.main.bundleIdentifier != nil && Bundle.main.bundleURL.pathExtension == "app"
    }

    private func requestNotificationPermissionIfNeeded() {
        guard Self.canNotify else { return }
        Task {
            let center = UNUserNotificationCenter.current()
            let settings = await center.notificationSettings()
            guard settings.authorizationStatus == .notDetermined else { return }
            _ = try? await center.requestAuthorization(options: [.alert, .sound])
        }
    }

    private func notify(title: String, body: String) {
        guard Self.canNotify else { return }
        Task {
            let center = UNUserNotificationCenter.current()
            let settings = await center.notificationSettings()
            guard settings.authorizationStatus == .authorized
                    || settings.authorizationStatus == .provisional else { return }
            let content = UNMutableNotificationContent()
            content.title = title
            content.body = body
            content.sound = .default
            let request = UNNotificationRequest(identifier: UUID().uuidString, content: content, trigger: nil)
            try? await center.add(request)
        }
    }
}
