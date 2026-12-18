import Foundation
import Testing

@testable import Manta

@Test func keychainPreparationRejectsOutsidePathsAndDoesNotCreateOnRun() throws {
  let fm = FileManager.default
  let root = fm.temporaryDirectory.appendingPathComponent(UUID().uuidString)
  let home = root.appendingPathComponent("accounts/antigravity/test")
  try fm.createDirectory(at: home, withIntermediateDirectories: true)
  defer { try? fm.removeItem(at: root) }
  #expect(throws: WorkspaceError.self) { try AgyKeychain.prepare(home: root, create: true) }
  #expect(throws: WorkspaceError.self) { try AgyKeychain.prepare(home: home, create: false) }
  #expect(try fm.contentsOfDirectory(atPath: home.path).isEmpty)
  let path = home.appendingPathComponent("keychain-password")
  let sample = Data((String(repeating: "a", count: 32) + "\n").utf8)
  try sample.write(to: path)
  try fm.setAttributes([.posixPermissions: 0o644], ofItemAtPath: path.path)
  #expect(throws: WorkspaceError.self) { try AgyKeychain.managedPassword(home: home) }
  try fm.setAttributes([.posixPermissions: 0o600], ofItemAtPath: path.path)
  #expect(try AgyKeychain.managedPassword(home: home).count == 32)
  try fm.moveItem(at: path, to: root.appendingPathComponent("other"))
  try fm.createSymbolicLink(at: path, withDestinationURL: root.appendingPathComponent("other"))
  #expect(throws: WorkspaceError.self) { try AgyKeychain.managedPassword(home: home) }
  try fm.createSymbolicLink(at: home.appendingPathComponent("Library"), withDestinationURL: root)
  #expect(throws: WorkspaceError.self) { try AgyKeychain.prepare(home: home, create: true) }
}
