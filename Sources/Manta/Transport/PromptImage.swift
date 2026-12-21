import Foundation

struct PromptImage {
    static let mimeType = "image/png"
    private static let signature = Data([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A])

    let url: URL

    init(_ url: URL) throws {
        guard url.isFileURL,
              (try? url.resourceValues(forKeys: [.isRegularFileKey]))?.isRegularFile == true,
              let file = try? FileHandle(forReadingFrom: url) else {
            throw AgentFailure(message: "添付画像を読み込めませんでした。")
        }
        defer { try? file.close() }
        guard (try? file.read(upToCount: Self.signature.count)) == Self.signature else {
            throw AgentFailure(message: "添付画像は PNG 形式である必要があります。")
        }
        self.url = url
    }

    func base64Data() throws -> String {
        do {
            return try Data(contentsOf: url).base64EncodedString()
        } catch {
            throw AgentFailure(message: "添付画像を読み込めませんでした。")
        }
    }
}
