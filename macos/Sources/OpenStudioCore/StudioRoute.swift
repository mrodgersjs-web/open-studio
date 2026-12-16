import Foundation

/// Destinations in the Go menu.
public enum StudioRoute: String, CaseIterable, Sendable {
    case home, marketing, video, image, audio

    public var path: String {
        switch self {
        case .home: return "/"
        case .marketing: return "/studios/marketing"
        case .video: return "/video"
        case .image: return "/image"
        case .audio: return "/audio"
        }
    }

    public var title: String {
        switch self {
        case .home: return "Home"
        case .marketing: return "Marketing Studio"
        case .video: return "Video"
        case .image: return "Image"
        case .audio: return "Audio"
        }
    }

    /// Cmd-1 ... Cmd-5.
    public var shortcutKey: Character {
        switch self {
        case .home: return "1"
        case .marketing: return "2"
        case .video: return "3"
        case .image: return "4"
        case .audio: return "5"
        }
    }
}
