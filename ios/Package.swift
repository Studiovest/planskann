// swift-tools-version:5.9
// Only for testing the shared code without Xcode: `swift test`. The app itself is built from project.yml.
import PackageDescription
let package = Package(name: "PlanskannCore", targets: [
    .target(name: "PlanskannCore", path: "Planskann/Core"),
    .testTarget(name: "CoreTests", dependencies: ["PlanskannCore"], path: "CoreTests"),
])
