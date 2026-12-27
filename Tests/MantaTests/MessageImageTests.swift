import Foundation
import ImageIO
import Testing
import UniformTypeIdentifiers

@testable import Manta

struct MessageImageTests {
  @MainActor @Test func imageLinesRespectCodeFencesAndMessageOrder() throws {
    let imageLine = "![確認画面](attachments/Result-01.png)"
    let reference = try #require(MessageImageReference(line: imageLine))
    #expect(reference.label == "確認画面")
    #expect(reference.filename == "Result-01.png")
    let message = "Before\r\n\(imageLine)\r\n```md\r\n\(imageLine)\r\n```\r\nAfter"
    for sent in [false, true] {
      let blocks = MessageBody.blocks(message, preserveProse: sent, showsImages: true)
      #expect(blocks == [.text("Before"), .image(reference), .code("md", imageLine), .text("After")])
      #expect(MessageBody.blocksForDisplay(blocks, lineLimit: 1).map(\.block) == Array(blocks.prefix(2)))
    }
    #expect(MessageBody.blocks(imageLine) == [.text(imageLine)])
    #expect(MessageImageReference(line: "![](attachments/one.JPG)")?.label == "画像")
  }

  @Test(arguments: [
    "![画像](https://example.com/a.png)",
    "![画像](/tmp/a.png)",
    "![画像](attachments/../a.png)",
    "![画像](attachments/nested/a.png)",
    "![画像](attachments/%2e%2e%2fa.png)",
    "![画像](attachments/a.png?download=1)",
    "![画像](attachments/.a.png)",
    "![画像](attachments/a.png\u{0000})",
    "![画像](attachments/a.svg)",
    "See ![画像](attachments/a.png)",
    "![画像](attachments/a.png) after",
  ]) func rejectsUnsupportedPathsAndInlineSyntax(_ line: String) {
    #expect(MessageImageReference(line: line) == nil)
  }

  @Test func decodesOnlyBoundedImagesInTheSelectedBot() throws {
    let files = FileManager.default
    let root = files.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? files.removeItem(at: root) }
    let chat = root.appendingPathComponent("chat")
    let allowed = chat.appendingPathComponent("attachments")
    try files.createDirectory(at: allowed, withIntermediateDirectories: true)
    let reference = try #require(MessageImageReference(line: "![Sample](attachments/a.png)"))
    let directory = MessageImageDirectory(profile: root, bot: chat)
    let file = allowed.appendingPathComponent(reference.filename)
    try Self.makePNG(at: file)

    let thumbnail = try #require(directory.thumbnail(reference, maxPixelSize: 32))
    #expect(thumbnail.width == 32)
    #expect(thumbnail.height == 16)
    let other = MessageImageDirectory(profile: root, bot: root.appendingPathComponent("bots/other"))
    #expect(other.thumbnail(reference, maxPixelSize: 32) == nil)

    let wrongType = try #require(MessageImageReference(line: "![Sample](attachments/a.jpg)"))
    let wrongFile = allowed.appendingPathComponent(wrongType.filename)
    try files.copyItem(at: file, to: wrongFile)
    #expect(directory.thumbnail(wrongType, maxPixelSize: 32) == nil)

    let handle = try FileHandle(forWritingTo: file)
    try handle.truncate(atOffset: 21 * 1_024 * 1_024)
    try handle.close()
    #expect(directory.thumbnail(reference, maxPixelSize: 32) == nil)
  }

  @Test func rejectsLinkSubstitutionAtEveryBotDirectoryLevel() throws {
    let files = FileManager.default
    let root = files.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? files.removeItem(at: root) }
    let bots = root.appendingPathComponent("bots")
    let bot = bots.appendingPathComponent("one")
    let allowed = bot.appendingPathComponent("attachments")
    try files.createDirectory(at: allowed, withIntermediateDirectories: true)
    let reference = try #require(MessageImageReference(line: "![Sample](attachments/a.png)"))
    let directory = MessageImageDirectory(profile: root, bot: bot)
    let file = allowed.appendingPathComponent(reference.filename)
    try Self.makePNG(at: file)

    for entry in [file, allowed, bot, bots] {
      let moved = root.appendingPathComponent("elsewhere")
      try files.moveItem(at: entry, to: moved)
      try files.createSymbolicLink(at: entry, withDestinationURL: moved)
      #expect(directory.thumbnail(reference, maxPixelSize: 32) == nil)
      try files.removeItem(at: entry)
      try files.moveItem(at: moved, to: entry)
    }
    let hardLink = root.appendingPathComponent("linked.png")
    try files.linkItem(at: file, to: hardLink)
    #expect(directory.thumbnail(reference, maxPixelSize: 32) == nil)
  }

  @Test func cachedImagesStillRequireAValidFile() async throws {
    let files = FileManager.default
    let root = files.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? files.removeItem(at: root) }
    let chat = root.appendingPathComponent("chat")
    let folder = chat.appendingPathComponent("attachments")
    try files.createDirectory(at: folder, withIntermediateDirectories: true)
    let reference = try #require(MessageImageReference(line: "![Sample](attachments/a.png)"))
    let directory = MessageImageDirectory(profile: root, bot: chat)
    let file = folder.appendingPathComponent(reference.filename)
    try Self.makePNG(at: file)
    let decoder = MessageImageDecoder()
    let first = await decoder.load(reference, from: directory, maxPixels: 640)
    let cached = await decoder.load(reference, from: directory, maxPixels: 640)
    #expect(first != nil && first === cached)
    try Data("invalid".utf8).write(to: file, options: .atomic)
    let replaced = await decoder.load(reference, from: directory, maxPixels: 640)
    #expect(replaced == nil)
    try files.removeItem(at: file)
    let missing = await decoder.load(reference, from: directory, maxPixels: 640)
    #expect(missing == nil)
  }

  static func makePNG(at file: URL) throws {
    let context = try #require(CGContext(
      data: nil, width: 128, height: 64, bitsPerComponent: 8, bytesPerRow: 0,
      space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue))
    context.setFillColor(CGColor(red: 0.2, green: 0.5, blue: 0.9, alpha: 1))
    context.fill(CGRect(x: 0, y: 0, width: 128, height: 64))
    let image = try #require(context.makeImage())
    let target = try #require(CGImageDestinationCreateWithURL(file as CFURL, UTType.png.identifier as CFString, 1, nil))
    CGImageDestinationAddImage(target, image, nil)
    #expect(CGImageDestinationFinalize(target))
  }
}
