import Foundation

/// Decides whether a navigation stays in the web view or goes to the default browser.
public enum LinkPolicy {
    public enum Decision: Equatable, Sendable {
        case allowInApp
        case openExternally
    }

    /// - Parameters:
    ///   - url: the navigation target.
    ///   - base: the configured server URL.
    ///   - isMainFrame: subframe loads (embeds, iframes) are never hijacked.
    public static func decide(url: URL, base: URL, isMainFrame: Bool) -> Decision {
        guard let scheme = url.scheme?.lowercased() else { return .allowInApp }
        switch scheme {
        case "about", "blob", "data", "file", "javascript":
            return .allowInApp
        case "http", "https":
            if !isMainFrame { return .allowInApp }
            return sameOrigin(url, base) ? .allowInApp : .openExternally
        default:
            // mailto:, tel:, custom app schemes
            return isMainFrame ? .openExternally : .allowInApp
        }
    }

    /// Same host (case-insensitive) and same effective port.
    public static func sameOrigin(_ a: URL, _ b: URL) -> Bool {
        guard let ha = a.host?.lowercased(), let hb = b.host?.lowercased(), ha == hb else { return false }
        return effectivePort(a) == effectivePort(b)
    }

    static func effectivePort(_ url: URL) -> Int {
        if let p = url.port { return p }
        return url.scheme?.lowercased() == "https" ? 443 : 80
    }
}
