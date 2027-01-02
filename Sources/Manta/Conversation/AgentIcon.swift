import SwiftUI

// Agent marks adapted from Orca. See AgentIcons/LICENSE.
struct AgentIcon: View {
  let provider: Provider
  var size: CGFloat = 16

  private static let images: [Provider: NSImage] = {
    let folder: URL?
    if Bundle.main.bundleURL.pathExtension == "app" {
      folder = Bundle.main.resourceURL?.appendingPathComponent("AgentIcons")
    } else {
      #if SWIFT_PACKAGE
      folder = Bundle.module.resourceURL?.appendingPathComponent("AgentIcons")
      #else
      folder = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("AgentIcons")
      #endif
    }
    var images = [Provider: NSImage]()
    for provider in Provider.allCases {
      let file = provider.rawValue + (provider == .agy ? ".png" : ".svg")
      if let url = folder?.appendingPathComponent(file) { images[provider] = NSImage(contentsOf: url) }
    }
    return images
  }()

  var body: some View {
    Group {
      if let mark = Self.images[provider] {
        Image(nsImage: mark)
          .renderingMode(provider == .codex || provider == .go ? .template : .original)
          .resizable().scaledToFit().foregroundStyle(Color.mantaInk)
      } else {
        Image(systemName: "terminal")
      }
    }
    .frame(width: size, height: size)
    .fixedSize().accessibilityHidden(true)
  }
}
