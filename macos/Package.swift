// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "OpenStudio",
    platforms: [.macOS(.v14)],
    products: [
        .executable(name: "OpenStudio", targets: ["OpenStudio"]),
    ],
    targets: [
        // Pure, UI-free logic (URL handling, link policy, download naming).
        .target(
            name: "OpenStudioCore",
            swiftSettings: [.swiftLanguageMode(.v6)]
        ),
        .executableTarget(
            name: "OpenStudio",
            dependencies: ["OpenStudioCore"],
            swiftSettings: [.swiftLanguageMode(.v6)]
        ),
        .testTarget(
            name: "OpenStudioCoreTests",
            dependencies: ["OpenStudioCore"],
            swiftSettings: [.swiftLanguageMode(.v6)]
        ),
    ]
)
