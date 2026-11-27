// swift-tools-version: 5.10
import PackageDescription

let package = Package(
    name: "FloorTestNativeCore",
    platforms: [.macOS(.v13), .iOS(.v16)],
    products: [
        .library(name: "FloorTestNativeCore", targets: ["FloorTestNativeCore"]),
    ],
    targets: [
        .target(
            name: "FloorTestNativeCore",
            path: "FloorTestNative",
            exclude: ["FloorTestNativeApp.swift", "Info.plist"],
            sources: ["APIClient.swift", "WelcomeBack.swift", "QueueDeck.swift", "AppMenu.swift", "Collections.swift"]
        ),
        .testTarget(
            name: "FloorTestNativeCoreTests",
            dependencies: ["FloorTestNativeCore"],
            path: "FloorTestNativeTests"
        ),
    ]
)
