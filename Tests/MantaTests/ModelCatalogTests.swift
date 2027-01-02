import Foundation
import Testing

@testable import Manta

struct ModelCatalogTests {
  private func read(_ provider: Provider, _ script: String) throws -> [AgentModel] {
    let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    let a = Account(provider: provider, name: "fixture")
    try FileManager.default.createDirectory(at: AgentRun.accountDirectory(a, home: root), withIntermediateDirectories: true)
    let file = root.appendingPathComponent("fixture")
    try ("#!/bin/sh\nset -eu\n" + script + "\n").write(to: file, atomically: true, encoding: .utf8)
    try FileManager.default.setAttributes([.posixPermissions: 0o700], ofItemAtPath: file.path)
    return try ModelCatalog.read(a, home: root, executable: file)
  }

  @Test func codexPaginatesWithoutStartingATurn() throws {
    let models = try read(.codex, #"""
    [ "$HOME" = "$CODEX_HOME" ] || exit 1
    read -r init
    echo '{"id":1,"result":{}}'
    read -r ready
    read -r list
    case "$list" in *model*list*) ;; *) exit 2 ;; esac
    echo '{"id":2,"result":{"data":[{"model":"a","displayName":"A","isDefault":true},{"model":"hidden","hidden":true}],"nextCursor":"page2"}}'
    read -r list
    case "$list" in *page2*) ;; *) exit 3 ;; esac
    echo '{"id":3,"result":{"data":[{"model":"a"},{"model":"b","displayName":"B"}]}}'
    """#)
    #expect(models == [AgentModel(id: "a", title: "A", isDefault: true), AgentModel(id: "b", title: "B")])
  }

  @Test func claudeUsesOnlyInitialization() throws {
    let models = try read(.claude, #"""
    case "$*" in *--no-session-persistence*) ;; *) exit 1 ;; esac
    read -r init
    id=$(printf '%s' "$init" | sed -n 's/.*"request_id":"\([^"]*\)".*/\1/p')
    printf '{"type":"control_response","response":{"request_id":"%s","subtype":"success","response":{"models":[{"value":"default","resolvedModel":"alpha"},{"value":"beta","displayName":"Beta"}]}}}\n' "$id"
    """#)
    #expect(models.map(\.id) == ["default", "beta"])
    #expect(models.first?.title == "alpha")
  }

  @Test func rejectsEmptyAndUnrelatedProviders() throws {
    let models = try read(.go, #"""
    [ "$1" = models ] && [ "$2" = --standalone ] || exit 1
    printf 'opencode/free\nopencode-go/kimi-k3\nopencode-go/bad model\nopencode-go/version-2\n'
    """#)
    #expect(models.map(\.id) == ["opencode-go/kimi-k3", "opencode-go/version-2"])
    #expect(throws: MantaError.self) { try read(.go, "echo opencode/free") }
    #expect(throws: MantaError.self) { try read(.go, "echo opencode-go/fake; exit 1") }
    let rows = ModelCatalog.listing("Fetching available models...\nmodel-high\tModel High\nx\tbad\textra\n", provider: .agy)
    #expect(rows == [AgentModel(id: "model-high", title: "Model High")])
  }
}
