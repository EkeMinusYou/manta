// swift-tools-version: 6.0
import PackageDescription
let package = Package(name: "Manta", platforms: [.macOS(.v15)], targets: [
    .executableTarget(name: "Manta", resources: [.copy("Syntax/Prism")]),
    .testTarget(name: "MantaTests", dependencies: ["Manta"])
], swiftLanguageModes: [.v5])
