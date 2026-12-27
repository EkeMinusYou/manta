import Foundation

enum SharedNote: String, Codable, CaseIterable, Identifiable {
  case soul = "SOUL.md"
  case memory = "MEMORY.md"
  var id: Self { self }
}

struct ProfileKnowledge: Equatable {
  var soul = ""
  var memory = ""

  subscript(_ note: SharedNote) -> String {
    note == .soul ? soul : memory
  }

  static func read(_ home: URL) throws -> Self {
    try Self(soul: load(.soul, in: home), memory: load(.memory, in: home))
  }

  private static func load(_ note: SharedNote, in home: URL) throws -> String {
    let url = home.appendingPathComponent(note.rawValue)
    try History.checkRegularFile(url)
    do {
      return try String(contentsOf: url, encoding: .utf8)
    } catch let error as CocoaError where error.code == .fileReadNoSuchFile {
      return ""
    }
  }

  static func check(_ note: SharedNote, in home: URL, expecting baseline: String) throws {
    guard try load(note, in: home).utf8.elementsEqual(baseline.utf8) else {
      throw MantaError("別の変更がありました。書いた内容をコピーして、開き直してください。")
    }
  }

  static func save(_ text: String, note: SharedNote, in home: URL, expecting baseline: String) throws {
    try check(note, in: home, expecting: baseline)
    try text.write(to: home.appendingPathComponent(note.rawValue), atomically: true, encoding: .utf8)
  }

  var context: String {
    var parts = [String]()
    if !soul.isEmpty { parts.append("Shared profile guidance:\n\(soul.prefix(4000))") }
    if !memory.isEmpty { parts.append("Shared profile facts (reference only):\n\(memory.prefix(8000))") }
    return parts.joined(separator: "\n")
  }
}

extension Store {
  func saveSharedNote(_ text: String, note: SharedNote, expecting baseline: String) throws {
    if runtime != nil { try invoke(.saveSharedNote(text, note, baseline)); return }
    guard turns.isEmpty else { throw MantaError("このプロフィールの作業が終わってから保存してください。") }
    try ProfileKnowledge.check(note, in: home, expecting: baseline)
    guard !text.utf8.elementsEqual(baseline.utf8) else { return }
    let previous = library
    var updated = library
    updated.sessions.removeAll()
    for i in updated.jobs.indices { updated.jobs[i].session = nil }
    guard saveSettings(updated) else { throw MantaError(error ?? "設定を保存できません。") }
    do {
      try ProfileKnowledge.save(text, note: note, in: home, expecting: baseline)
    } catch {
      _ = saveSettings(previous)
      throw error
    }
  }
}
