import Testing
import Foundation
@testable import OpenStudioCore

@Suite("ServerURL")
struct ServerURLTests {
    @Test func defaultIsValid() {
        #expect(ServerURL.resolved(nil).absoluteString == "http://100.90.239.71:4388")
    }
    @Test func addsSchemeAndTrimsSlash() throws {
        let url = try ServerURL.normalize("  Studio.local:4388/  ").get()
        #expect(url.absoluteString == "http://studio.local:4388")
    }
    @Test func stripsQueryFragmentCredentials() throws {
        let url = try ServerURL.normalize("https://u:p@Host.example/app/?a=1#x").get()
        #expect(url.absoluteString == "https://host.example/app")
    }
    @Test func rejectsBadInput() {
        #expect(ServerURL.normalize("   ") == .failure(.empty))
        #expect(ServerURL.normalize("ftp://host") == .failure(.unsupportedScheme("ftp")))
        #expect(ServerURL.normalize("http://") == .failure(.missingHost))
    }
    @Test func resolvedFallsBackToDefault() {
        #expect(ServerURL.resolved("ftp://nope").absoluteString == ServerURL.defaultString)
    }
    @Test func joinsPaths() {
        let base = URL(string: "http://h:1")!
        #expect(ServerURL.url(base: base, path: "/video").absoluteString == "http://h:1/video")
        #expect(ServerURL.url(base: base, path: "/").absoluteString == "http://h:1")
    }
}

@Suite("LinkPolicy")
struct LinkPolicyTests {
    let base = URL(string: "http://100.90.239.71:4388")!
    @Test func sameOriginStays() {
        let u = URL(string: "http://100.90.239.71:4388/video?x=1")!
        #expect(LinkPolicy.decide(url: u, base: base, isMainFrame: true) == .allowInApp)
    }
    @Test func otherHostGoesExternal() {
        let u = URL(string: "https://github.com/mrodgersjs-web/open-studio")!
        #expect(LinkPolicy.decide(url: u, base: base, isMainFrame: true) == .openExternally)
    }
    @Test func otherPortGoesExternal() {
        let u = URL(string: "http://100.90.239.71:9999/")!
        #expect(LinkPolicy.decide(url: u, base: base, isMainFrame: true) == .openExternally)
    }
    @Test func subframesAreNotHijacked() {
        let u = URL(string: "https://www.youtube.com/embed/x")!
        #expect(LinkPolicy.decide(url: u, base: base, isMainFrame: false) == .allowInApp)
    }
    @Test func blobAndDataStay() {
        #expect(LinkPolicy.decide(url: URL(string: "blob:http://100.90.239.71:4388/abc")!, base: base, isMainFrame: true) == .allowInApp)
        #expect(LinkPolicy.decide(url: URL(string: "data:text/plain;base64,QQ==")!, base: base, isMainFrame: true) == .allowInApp)
    }
    @Test func mailtoGoesExternal() {
        #expect(LinkPolicy.decide(url: URL(string: "mailto:a@b.c")!, base: base, isMainFrame: true) == .openExternally)
    }
    @Test func hostCaseInsensitiveAndDefaultPorts() {
        let b = URL(string: "https://Studio.example")!
        #expect(LinkPolicy.sameOrigin(URL(string: "https://studio.example:443/x")!, b))
        #expect(!LinkPolicy.sameOrigin(URL(string: "http://studio.example/x")!, b))
    }
}

@Suite("DownloadNaming")
struct DownloadNamingTests {
    @Test func stripsPathsAndBadChars() {
        #expect(DownloadNaming.sanitize("../../etc/passwd") == "passwd")
        #expect(DownloadNaming.sanitize("a:b*c?.mp4") == "abc.mp4")
        #expect(DownloadNaming.sanitize("C:\\Users\\x\\clip.mov") == "clip.mov")
    }
    @Test func emptyAndDotFilesFallBack() {
        #expect(DownloadNaming.sanitize(nil) == "download")
        #expect(DownloadNaming.sanitize("   ") == "download")
        #expect(DownloadNaming.sanitize("...") == "download")
        #expect(DownloadNaming.sanitize(".hidden.png") == "hidden.png")
    }
    @Test func percentDecoding() {
        #expect(DownloadNaming.sanitize("my%20clip.mp4") == "my clip.mp4")
    }
    @Test func longNamesKeepExtension() {
        let long = String(repeating: "a", count: 400) + ".mp4"
        let out = DownloadNaming.sanitize(long)
        #expect(out.count <= 200)
        #expect(out.hasSuffix(".mp4"))
    }
    @Test func collisionNaming() {
        let taken: Set<String> = ["clip.mp4", "clip 2.mp4"]
        #expect(DownloadNaming.uniqueName("clip.mp4") { taken.contains($0) } == "clip 3.mp4")
        #expect(DownloadNaming.uniqueName("new.mp4") { taken.contains($0) } == "new.mp4")
        #expect(DownloadNaming.uniqueName("README") { $0 == "README" } == "README 2")
    }
    @Test func chooseNameUsesURLAndMime() {
        let url = URL(string: "http://h/api/files/render")!
        #expect(DownloadNaming.chooseName(suggested: nil, url: url, mimeType: "video/mp4") == "render.mp4")
        #expect(DownloadNaming.chooseName(suggested: "x.wav", url: url) == "x.wav")
        #expect(DownloadNaming.chooseName(suggested: nil, url: nil) == "download")
    }
}

@Suite("StudioRoute")
struct StudioRouteTests {
    @Test func shortcutsAreUniqueAndPathsMatchSpec() {
        let keys = StudioRoute.allCases.map(\.shortcutKey)
        #expect(Set(keys).count == keys.count)
        #expect(StudioRoute.marketing.path == "/studios/marketing")
        #expect(StudioRoute.audio.shortcutKey == "5")
    }
}
