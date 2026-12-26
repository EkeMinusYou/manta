import SwiftUI
import ImageIO
import UniformTypeIdentifiers

struct ChatImage: Identifiable {
  let id = UUID()
  let png: Data
  let thumbnail: NSImage

  init(data: Data) throws {
    guard data.count <= 32 * 1024 * 1024,
      let source = CGImageSourceCreateWithData(data as CFData, nil),
      let type = CGImageSourceGetType(source), UTType(type as String)?.conforms(to: .image) == true
    else { throw MantaError("画像を読み込めません。32 MB 以下の画像を選んでください。") }
    func resize(_ size: Int) throws -> CGImage {
      let options: [CFString: Any] = [
        kCGImageSourceCreateThumbnailFromImageAlways: true,
        kCGImageSourceCreateThumbnailWithTransform: true,
        kCGImageSourceThumbnailMaxPixelSize: size,
      ]
      guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary)
      else { throw MantaError("画像を開けません。別の画像を選んでください。") }
      return image
    }
    thumbnail = NSImage(cgImage: try resize(144), size: .zero)
    for side in [2048, 1440, 960] {
      let bitmap = NSBitmapImageRep(cgImage: try resize(side))
      if let bytes = bitmap.representation(using: .png, properties: [:]),
        bytes.count <= 4 * 1024 * 1024 {
        png = bytes
        return
      }
    }
    throw MantaError("画像を圧縮できません。小さくしてからもう一度添付してください。")
  }

  func save(in folder: URL) throws -> URL {
    let directory = folder.resolvingSymlinksInPath().appendingPathComponent("attachments", isDirectory: true)
    if !FileManager.default.fileExists(atPath: directory.path) {
      try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: false,
                                              attributes: [.posixPermissions: 0o700])
    }
    guard directory.resolvingSymlinksInPath().path == directory.path else {
      throw MantaError("添付先のフォルダが無効です。")
    }
    let file = directory.appendingPathComponent(id.uuidString + ".png")
    try png.write(to: file, options: .withoutOverwriting)
    return file
  }
}

extension Store {
  private func attach(_ count: Int, data: (Int) throws -> Data) {
    guard count + draftImages.count <= 4 else {
      error = "画像は一度に4枚まで添付できます。"
      return
    }
    _ = attempt {
      let images = try (0..<count).map { try ChatImage(data: data($0)) }
      draftImages += images
    }
  }

  func attachFiles(_ files: [URL]) {
    attach(files.count) { index in
      let file = files[index]
      let values = try file.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey])
      guard file.isFileURL, values.isRegularFile == true, let size = values.fileSize,
        size <= 32 * 1024 * 1024 else { throw MantaError("32 MB 以下の画像を選んでください。") }
      return try Data(contentsOf: file)
    }
  }

  func pasteImages(_ pasteboard: NSPasteboard) -> Bool {
    if let files = pasteboard.readObjects(forClasses: [NSURL.self], options: [
      .urlReadingFileURLsOnly: true, .urlReadingContentsConformToTypes: [UTType.image.identifier],
    ]) as? [URL], !files.isEmpty {
      attachFiles(files)
      return true
    }
    guard let type = pasteboard.availableType(from: [.png, .tiff]),
          let data = pasteboard.data(forType: type) else { return false }
    attach(1) { _ in data }
    return true
  }
}

struct AttachImageButton: View {
  @EnvironmentObject private var store: Store
  var body: some View {
    Button {
      let panel = NSOpenPanel()
      panel.allowedContentTypes = [.image]
      panel.allowsMultipleSelection = true
      let bot = store.selected
      if panel.runModal() == .OK, bot == store.selected { store.attachFiles(panel.urls) }
    } label: {
      Image(systemName: "paperclip").font(.system(size: 16)).frame(width: 28, height: 36)
    }.buttonStyle(.plain).foregroundStyle(Color.mantaMuted)
      .help("画像を添付（Ctrl+V または ⌘V で貼り付け）").accessibilityLabel("画像を添付")
  }
}

struct ChatAttachments: View {
  @EnvironmentObject private var store: Store
  var body: some View {
    if let queue = store.outbox[store.selected], let first = queue.first {
      HStack {
        Label("送信待ち \(queue.count)件", systemImage: "clock").fixedSize()
        Text(verbatim: first.text.isEmpty ? "画像 \(first.images.count)枚" : first.text).lineLimit(1)
        Spacer(minLength: 0)
        if !store.busy {
          Button("再送") { store.sendNext(store.selected) }.buttonStyle(.manta(.link))
        }
        Button { store.outbox[store.selected]?.removeFirst() } label: {
          Image(systemName: "xmark")
        }.buttonStyle(PanelButton()).help("先頭の送信を取り消す")
      }.foregroundStyle(Color.mantaMuted)
    }
    if !store.draftImages.isEmpty {
      HStack(spacing: 12) {
        ForEach(store.draftImages) { image in
          Image(nsImage: image.thumbnail).resizable().scaledToFill()
            .frame(width: 54, height: 48).clipShape(RoundedRectangle(cornerRadius: 8))
            .overlay(alignment: .topTrailing) {
              Button { store.draftImages.removeAll { $0.id == image.id } } label: {
                Image(systemName: "xmark.circle.fill").font(.system(size: 18))
                  .symbolRenderingMode(.palette).foregroundStyle(.white, .black.opacity(0.8))
              }.buttonStyle(.plain).help("添付を外す").accessibilityLabel("添付を外す")
            }
        }
      }
    }
  }
}
