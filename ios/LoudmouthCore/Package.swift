// swift-tools-version:6.0
import PackageDescription

// Platform-independent contract and library logic for the iOS app. It has no UI or persistence
// dependency, so `swift test` runs it with only the Command Line Tools installed.
let package = Package(
    name: "LoudmouthCore",
    platforms: [.iOS(.v18), .macOS(.v14)],
    products: [
        .library(name: "LoudmouthCore", targets: ["LoudmouthCore"]),
    ],
    targets: [
        .target(name: "LoudmouthCore"),
        .testTarget(
            name: "LoudmouthCoreTests",
            dependencies: ["LoudmouthCore"],
            resources: [.copy("Fixtures")]
        ),
    ]
)
