import Foundation

/// Safe file names for downloads and collision-free destination choice.
public enum DownloadNaming {
    public static let fallbackName = "download"
    static let maxLength = 200

    /// Strips path separators, control characters and leading dots, and bounds the length
    /// while keeping the extension.
    public static func sanitize(_ suggested: String?) -> String {
        var name = (suggested ?? "").removingPercentEncoding ?? (suggested ?? "")
        name = name.replacingOccurrences(of: "\\", with: "/")
        if let last = name.split(separator: "/", omittingEmptySubsequences: true).last {
            name = String(last)
        } else {
            name = ""
        }
        let banned = CharacterSet.controlCharacters
            .union(CharacterSet(charactersIn: ":*?\"<>|\u{0}"))
        name = name.unicodeScalars.filter { !banned.contains($0) }
            .map(String.init).joined()
        name = name.trimmingCharacters(in: .whitespacesAndNewlines)
        while name.hasPrefix(".") { name.removeFirst() }
        if name.isEmpty { return fallbackName }
        if name.count > maxLength {
            let ext = (name as NSString).pathExtension
            let stem = (name as NSString).deletingPathExtension
            let keep = max(1, maxLength - (ext.isEmpty ? 0 : ext.count + 1))
            name = String(stem.prefix(keep)) + (ext.isEmpty ? "" : "." + ext)
        }
        return name
    }

    /// Returns `name`, or `name 2.ext`, `name 3.ext`, ... until `exists` says it is free.
    public static func uniqueName(_ name: String, exists: (String) -> Bool) -> String {
        if !exists(name) { return name }
        let ext = (name as NSString).pathExtension
        let stem = (name as NSString).deletingPathExtension
        var n = 2
        while true {
            let candidate = ext.isEmpty ? "\(stem) \(n)" : "\(stem) \(n).\(ext)"
            if !exists(candidate) { return candidate }
            n += 1
        }
    }

    /// Picks a file name for a download, preferring the server suggestion, then the URL.
    public static func chooseName(suggested: String?, url: URL?, mimeType: String? = nil) -> String {
        var name = sanitize(suggested)
        if name == fallbackName, let last = url?.lastPathComponent, !last.isEmpty, last != "/" {
            name = sanitize(last)
        }
        if (name as NSString).pathExtension.isEmpty, let ext = ext(forMime: mimeType) {
            name += "." + ext
        }
        return name
    }

    static func ext(forMime mime: String?) -> String? {
        switch mime?.lowercased().split(separator: ";").first.map(String.init) {
        case "video/mp4": return "mp4"
        case "video/quicktime": return "mov"
        case "video/webm": return "webm"
        case "audio/mpeg": return "mp3"
        case "audio/wav", "audio/x-wav": return "wav"
        case "audio/mp4", "audio/aac": return "m4a"
        case "image/png": return "png"
        case "image/jpeg": return "jpg"
        case "image/webp": return "webp"
        case "application/zip": return "zip"
        case "application/json": return "json"
        default: return nil
        }
    }
}
