import Darwin
import ImageIO
import SwiftUI
import UniformTypeIdentifiers

struct MessageImageReference: Hashable {
  let label: String
  let filename: String

  private static let types: [String: UTType] = [
    "png": .png, "jpg": .jpeg, "jpeg": .jpeg, "gif": .gif, "webp": .webP, "heic": .heic,
    "heif": .heif, "tif": .tiff, "tiff": .tiff, "bmp": .bmp,
  ]

  let type: UTType

  init?(line: String) {
    let marker = "](attachments/"
    guard line.hasPrefix("!["), line.hasSuffix(")"), let separator = line.range(of: marker)
    else { return nil }
    let description = line[line.index(line.startIndex, offsetBy: 2)..<separator.lowerBound]
    guard !description.contains("["), !description.contains("]") else { return nil }

    let name = line[separator.upperBound..<line.index(before: line.endIndex)]
    func isAlphanumeric(_ byte: UInt8) -> Bool {
      (48...57).contains(byte) || (65...90).contains(byte) || (97...122).contains(byte)
    }
    guard let first = name.utf8.first, isAlphanumeric(first), name.utf8.count <= 160,
      name.utf8.allSatisfy({ isAlphanumeric($0) || $0 == 45 || $0 == 46 || $0 == 95 }),
      let type = Self.types[(String(name) as NSString).pathExtension.lowercased()]
    else { return nil }

    let label = description.trimmingCharacters(in: .whitespaces)
    self.label = label.isEmpty ? "画像" : label
    filename = String(name)
    self.type = type
  }
}

struct MessageImageDirectory: Hashable {
  let profile: URL
  let bot: URL

  func thumbnail(_ reference: MessageImageReference, maxPixelSize: Int) -> CGImage? {
    guard let file = attachment(reference) else { return nil }
    return file.thumbnail(reference, maxPixelSize: maxPixelSize)
  }

  struct Attachment {
    let handle: FileHandle
    let info: stat
    static let maxBytes = 20 * 1_024 * 1_024

    func thumbnail(_ reference: MessageImageReference, maxPixelSize: Int) -> CGImage? {
      guard let data = try? handle.read(upToCount: Self.maxBytes + 1), data.count == info.st_size,
        let source = CGImageSourceCreateWithData(
          data as CFData, [kCGImageSourceShouldCache: false] as CFDictionary),
        let type = CGImageSourceGetType(source), type as String == reference.type.identifier,
        let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
        let width = properties[kCGImagePropertyPixelWidth] as? Int,
        let height = properties[kCGImagePropertyPixelHeight] as? Int,
        (1...16_384).contains(width), (1...16_384).contains(height), width * height <= 100_000_000
      else { return nil }

      return CGImageSourceCreateThumbnailAtIndex(
        source, 0,
        [
          kCGImageSourceCreateThumbnailFromImageAlways: true,
          kCGImageSourceCreateThumbnailWithTransform: true,
          kCGImageSourceShouldCacheImmediately: true,
          kCGImageSourceThumbnailMaxPixelSize: maxPixelSize,
        ] as CFDictionary)
    }
  }

  func attachment(_ reference: MessageImageReference) -> Attachment? {
    let root = profile.standardizedFileURL
    let parts = bot.standardizedFileURL.pathComponents
    guard root.isFileURL, bot.isFileURL, parts.starts(with: root.pathComponents) else { return nil }
    let botParts = Array(parts.dropFirst(root.pathComponents.count))
    guard botParts == ["chat"]
      || (botParts.count == 2 && botParts[0] == "bots" && Library.valid(botParts[1]))
    else { return nil }

    let directoryFlags = O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC
    var directory = open(root.path, directoryFlags)
    guard directory >= 0 else { return nil }
    defer { close(directory) }
    for part in botParts + ["attachments"] {
      let child = openat(directory, part, directoryFlags)
      guard child >= 0 else { return nil }
      close(directory)
      directory = child
    }

    let file = openat(directory, reference.filename, O_RDONLY | O_NOFOLLOW | O_CLOEXEC | O_NONBLOCK)
    guard file >= 0 else { return nil }
    let handle = FileHandle(fileDescriptor: file, closeOnDealloc: true)
    var info = stat()
    guard fstat(file, &info) == 0, info.st_mode & S_IFMT == S_IFREG, info.st_nlink == 1,
      info.st_size > 0, info.st_size <= Attachment.maxBytes
    else { return nil }
    return Attachment(handle: handle, info: info)
  }
}

actor MessageImageDecoder {
  private let cache: NSCache<NSString, CGImage> = {
    let cache = NSCache<NSString, CGImage>()
    cache.countLimit = 32
    cache.totalCostLimit = 24 * 1024 * 1024
    return cache
  }()
  static let shared = MessageImageDecoder()

  func load(
    _ reference: MessageImageReference, from directory: MessageImageDirectory, maxPixels: Int
  ) -> CGImage? {
    // Validate the path and opened file even on cache hits. Never reuse a replaced attachment.
    guard !Task.isCancelled, let file = directory.attachment(reference) else { return nil }
    let info = file.info
    let key = [directory.profile.path, directory.bot.path, reference.filename, String(maxPixels),
               String(info.st_dev), String(info.st_ino), String(info.st_size),
               String(info.st_ctimespec.tv_sec), String(info.st_ctimespec.tv_nsec)]
      .joined(separator: "\0") as NSString
    if let image = cache.object(forKey: key) { return image }
    guard let image = file.thumbnail(reference, maxPixelSize: maxPixels) else { return nil }
    if maxPixels <= 640 {
      cache.setObject(image, forKey: key, cost: image.bytesPerRow * image.height)
    }
    return image
  }
}

struct MessageImageView: View {
  @Environment(\.display) private var display
  @State private var thumbnail: CGImage?
  @State private var failed = false
  @State private var expanded = false
  let reference: MessageImageReference
  let directory: MessageImageDirectory

  var body: some View {
    Group {
      if let thumbnail {
        Button {
          expanded = true
        } label: {
          let ratio = CGFloat(thumbnail.width) / CGFloat(thumbnail.height)
          Image(decorative: thumbnail, scale: 1)
            .resizable()
            .scaledToFit()
            .frame(maxWidth: min(320, CGFloat(thumbnail.width), 220 * ratio))
            .background(Color.mantaSurface)
            .clipShape(RoundedRectangle(cornerRadius: 10))
            .overlay {
              RoundedRectangle(cornerRadius: 10).strokeBorder(Color.mantaLine)
            }
            .overlay(alignment: .bottomTrailing) {
              Image(systemName: "arrow.up.left.and.arrow.down.right")
                .font(.system(size: 12, weight: .medium))
                .padding(7)
                .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 6))
                .padding(7)
            }
        }
        .mantaButtonStyle(.plain)
        .help("画像を拡大")
        .accessibilityLabel("\(reference.label)を拡大")
      } else {
        Label(
          failed ? "画像を表示できません" : "画像を読み込み中",
          systemImage: failed ? "photo.badge.exclamationmark" : "photo"
        )
        .font(display.ui(12)).foregroundStyle(Color.mantaMuted)
        .padding(10)
        .background(Color.mantaInspector, in: RoundedRectangle(cornerRadius: 8))
      }
    }
    // Reserve the same bounds before and after decoding, including inside a user bubble.
    .frame(maxWidth: 320, alignment: .leading)
    .frame(height: 220, alignment: .center)
    .task {
      let image = await MessageImageDecoder.shared.load(reference, from: directory, maxPixels: 640)
      guard !Task.isCancelled else { return }
      thumbnail = image
      failed = image == nil
    }
    .mantaSheet(isPresented: $expanded) {
      EnlargedMessageImage(reference: reference, directory: directory, thumbnail: thumbnail)
    }
  }
}

private struct EnlargedMessageImage: View {
  @Environment(\.dismiss) private var dismiss
  @Environment(\.display) private var display
  @State private var enlarged: CGImage?
  let reference: MessageImageReference
  let directory: MessageImageDirectory
  let thumbnail: CGImage?

  var body: some View {
    VStack(alignment: .leading, spacing: 12) {
      HStack {
        Text(verbatim: reference.label).font(display.ui(15, .semibold)).lineLimit(1)
        Spacer()
        Button("閉じる") { dismiss() }.keyboardShortcut(.cancelAction)
      }
      if let image = enlarged ?? thumbnail {
        Image(image, scale: 1, label: Text(verbatim: reference.label))
          .resizable()
          .scaledToFit()
          .frame(maxWidth: .infinity, maxHeight: .infinity)
      }
    }
    .padding(20)
    .frame(idealWidth: 960, idealHeight: 660)
    .background(Color.mantaSurface)
    .task {
      let image = await MessageImageDecoder.shared.load(reference, from: directory, maxPixels: 2048)
      if !Task.isCancelled { enlarged = image }
    }
  }
}
