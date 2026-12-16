import Foundation

/// Normalisation and validation of the user-editable server URL setting.
public enum ServerURL {
    public static let defaultsKey = "serverURL"
    public static let defaultString = "http://100.90.239.71:4388"
    public static let repoURL = URL(string: "https://github.com/mrodgersjs-web/open-studio")!

    public enum ValidationError: Error, Equatable, Sendable {
        case empty
        case unsupportedScheme(String)
        case missingHost
        case invalid
    }

    /// Turns whatever the user typed into a canonical base URL.
    /// - Adds `http://` when no scheme is given.
    /// - Accepts only http/https and requires a host.
    /// - Strips query, fragment and trailing slashes (a path prefix is kept).
    public static func normalize(_ raw: String) -> Result<URL, ValidationError> {
        var text = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        if text.isEmpty { return .failure(.empty) }
        if !text.contains("://") { text = "http://" + text }
        guard var comps = URLComponents(string: text) else { return .failure(.invalid) }
        guard let scheme = comps.scheme?.lowercased() else { return .failure(.invalid) }
        guard scheme == "http" || scheme == "https" else {
            return .failure(.unsupportedScheme(scheme))
        }
        guard let host = comps.host, !host.isEmpty else { return .failure(.missingHost) }
        comps.scheme = scheme
        comps.host = host.lowercased()
        comps.query = nil
        comps.fragment = nil
        comps.user = nil
        comps.password = nil
        var path = comps.path
        while path.hasSuffix("/") { path.removeLast() }
        comps.path = path
        guard let url = comps.url else { return .failure(.invalid) }
        return .success(url)
    }

    /// Normalised URL, or the default when the stored value is unusable.
    public static func resolved(_ raw: String?) -> URL {
        if let raw, case .success(let url) = normalize(raw) { return url }
        return URL(string: defaultString)!
    }

    /// Joins an in-app path such as `/video` onto the base URL.
    public static func url(base: URL, path: String) -> URL {
        guard !path.isEmpty, path != "/" else { return base }
        let suffix = path.hasPrefix("/") ? path : "/" + path
        return URL(string: base.absoluteString + suffix) ?? base
    }

    public static func message(for error: ValidationError) -> String {
        switch error {
        case .empty: return "Enter a server address."
        case .unsupportedScheme(let s): return "Only http and https are supported (got \(s))."
        case .missingHost: return "The address needs a host name or IP."
        case .invalid: return "That does not look like a valid address."
        }
    }
}
