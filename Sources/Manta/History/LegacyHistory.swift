import CryptoKit
import Foundation

extension History {
    func importLegacy() throws {
        let fileManager = FileManager.default
        let home = try fileManager.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)
        var sources = home.filter {
            $0.lastPathComponent == "conversation.jsonl" ||
                ($0.lastPathComponent.hasPrefix("conversation-archive-") && $0.pathExtension == "jsonl")
        }.map { ($0, $0.lastPathComponent) }

        let threads = folder.appendingPathComponent("threads", isDirectory: true)
        if let info = try? threads.resourceValues(forKeys: [.isDirectoryKey, .isSymbolicLinkKey]),
           info.isDirectory == true, info.isSymbolicLink != true {
            let entries = try fileManager.contentsOfDirectory(at: threads, includingPropertiesForKeys: nil)
            sources += entries.filter {
                $0.pathExtension == "jsonl" && !$0.lastPathComponent.contains("-before-rewind-")
            }.map { ($0, "threads/" + $0.lastPathComponent) }
        }

        let fractionalDate = ISO8601DateFormatter()
        fractionalDate.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        let wholeDate = ISO8601DateFormatter()

        for (url, key) in sources.sorted(by: { $0.1 < $1.1 }) {
            let info = try url.resourceValues(forKeys: [
                .isRegularFileKey, .isSymbolicLinkKey, .fileSizeKey, .contentModificationDateKey, .fileResourceIdentifierKey
            ])
            guard info.isRegularFile == true, info.isSymbolicLink != true else { continue }
            let stamp = "scope-1/\(info.fileSize ?? -1)/\(info.contentModificationDate?.timeIntervalSince1970 ?? 0)/\(String(describing: info.fileResourceIdentifier))"
            guard try legacyStamp(key) != stamp else { continue }

            let isInternal = key.range(
                of: #"\Athreads/tidy-[0-9]{14}-[0-9a-f]{8}\.jsonl\z"#, options: .regularExpression
            ) != nil
            let content = try Data(contentsOf: url, options: .mappedIfSafe)
            try transaction {
                for line in content.split(separator: 0x0A) {
                    guard let record = try? JSONDecoder().decode(LegacyMessage.self, from: Data(line)),
                          ["user", "assistant"].contains(record.role),
                          let date = fractionalDate.date(from: record.at) ?? wholeDate.date(from: record.at) else {
                        continue
                    }
                    let role = record.injected ? "system" : record.role
                    let fingerprint = "\(record.at)\n\(role)\n\(record.text)"
                    let id = "legacy-" + SHA256.hash(data: Data(fingerprint.utf8)).hexString
                    try insertLegacy(Message(id: id, date: date, role: role, text: record.text), isInternal: isInternal)
                }
                try setLegacyStamp(key, stamp)
            }
        }
    }
}

private struct LegacyMessage: Decodable {
    let at: String
    let role: String
    let text: String
    let hostTurn: String?
    let scheduleId: String?
    let workerWakeId: String?
    let itemWakeUid: String?
    let autoContinue: Bool?

    var injected: Bool {
        role == "user" && (hostTurn != nil || scheduleId != nil || workerWakeId != nil || itemWakeUid != nil || autoContinue == true)
    }
}

extension SHA256Digest {
    var hexString: String { map { String(format: "%02x", $0) }.joined() }
}
