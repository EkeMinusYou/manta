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
    echo '{"id":2,"result":{"data":[{"model":"a","displayName":"A","isDefault":true,"supportedReasoningEfforts":[{"reasoningEffort":"high"},{"reasoningEffort":"xhigh"}]},{"model":"hidden","hidden":true}],"nextCursor":"page2"}}'
    read -r list
    case "$list" in *page2*) ;; *) exit 3 ;; esac
    echo '{"id":3,"result":{"data":[{"model":"a"},{"model":"b","displayName":"B"}]}}'
    """#)
    #expect(models == [AgentModel(id: "a", title: "A", isDefault: true, efforts: ["high", "xhigh"]), AgentModel(id: "b", title: "B")])
  }

  @Test func claudeUsesOnlyInitialization() throws {
    let models = try read(.claude, #"""
    case "$*" in *--no-session-persistence*) ;; *) exit 1 ;; esac
    read -r init
    id=$(printf '%s' "$init" | sed -n 's/.*"request_id":"\([^"]*\)".*/\1/p')
    printf '{"type":"control_response","response":{"request_id":"%s","subtype":"success","response":{"models":[{"value":"default","resolvedModel":"alpha","supportedEffortLevels":["low","max"]},{"value":"beta","displayName":"Beta"}]}}}\n' "$id"
    """#)
    #expect(models.map(\.id) == ["default", "beta"])
    #expect(models.first?.title == "alpha")
    #expect(models.first?.efforts == ["low", "max"])
    #expect(models.last?.efforts == [])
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

extension ModelCatalogTests {
  @Test func choicesTrackTheModelAndKeepLegacyDefaults() throws {
    let legacy = try JSONDecoder().decode(Choice.self, from: Data(#"{"accountID":"codex/dev","mode":"","model":"a"}"#.utf8))
    #expect(legacy.effort == nil)
    let menu = ModelMenu(items: [
      AgentModel(id: "a", title: "A", isDefault: true, efforts: ["low", "high"]),
      AgentModel(id: "b", title: "B"),
    ], provider: .codex, choice: legacy)
    #expect(menu.submenus == ["", "a"])
    #expect(menu.models[""]?.efforts == ["low", "high"])
    #expect(menu.levels(for: try #require(menu.models["a"])).map(\.id) == ["", "low", "high"])
    #expect(throws: MantaError.self) { try Effort.validate(Choice(effort: "--test"), provider: .claude) }
  }

  @Test func agyOnlyGroupsReportedLevelsAndRecognizesSavedVariants() throws {
    let rows = Effort.families([
      AgentModel(id: "alpha-high", title: "Alpha (High)"),
      AgentModel(id: "alpha-low", title: "Alpha (Low)"),
      AgentModel(id: "beta-high", title: "Beta")
    ])
    let menu = ModelMenu(items: rows, provider: .agy, choice: Choice(model: "alpha-low"))
    #expect(menu.selectedID == "alpha")
    #expect(menu.effort == "low")
    #expect(menu.submenus == ["alpha"])
    #expect(menu.levels(for: try #require(menu.models["alpha"])).map(\.id) == ["low", "high"])
    #expect(menu.models["beta-high"] != nil)
  }

  @Test func goVariantsAreProviderScoped() throws {
    let data = Data(#"""
      {"data":[{"providerID":"opencode-go","id":"model","variants":[{"id":"low"},{"id":"max"},{"id":"max"},{"id":"bad/path"}]},
        {"providerID":"other","id":"model","variants":[{"id":"xhigh"}]},
        {"providerID":"opencode-go","id":"disabled","enabled":false,"variants":[{"id":"low"}]}]}
      """#.utf8)
    #expect(try GoVariants.parse(data) == ["opencode-go/model": ["low", "max"]])
  }
}

extension ModelCatalogTests {
  @Test func claudeLaunchUsesTheChosenEffort() throws {
    let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
    let file = root.appendingPathComponent("fixture")
    try #"""
    #!/bin/sh
    set -eu
    case "$*" in *"--model opus --effort max"*) ;; *) exit 1 ;; esac
    read -r init
    id=$(printf '%s' "$init" | sed -n 's/.*"request_id":"\([^"]*\)".*/\1/p')
    printf '{"type":"control_response","response":{"request_id":"%s","subtype":"success"}}\n' "$id"
    read -r message
    echo '{"type":"result","subtype":"success","session_id":"test"}'
    """#.write(to: file, atomically: true, encoding: .utf8)
    try FileManager.default.setAttributes([.posixPermissions: 0o700], ofItemAtPath: file.path)
    let account = Account(provider: .claude, name: "test")
    try FileManager.default.createDirectory(at: AgentRun.accountDirectory(account, home: root),
                                            withIntermediateDirectories: true)
    try AgentRun().run(account: account, home: root, cwd: root,
                       choice: Choice(accountID: account.id, model: "opus", effort: "max"),
                       session: nil, prompt: "hi", executable: file) { _ in }
  }

  @Test(arguments: ["high", "low"])
  func antigravityChecksTheAppliedLevel(_ applied: String) throws {
    let process = Process()
    process.executableURL = URL(fileURLWithPath: "/bin/sh")
    process.arguments = ["-eu", "-c", #"""
      read -r initialize
      echo '{"id":1,"result":{}}'
      read -r session
      echo '{"id":2,"result":{"sessionId":"abc","configOptions":[{"id":"model"}]}}'
      read -r model
      case "$model" in *'"value":"alpha-high"'*) ;; *) exit 3 ;; esac
      echo '{"id":3,"result":{"configOptions":[{"id":"model","currentValue":"alpha"},{"id":"thought_level","currentValue":"\#(applied)"}]}}'
      read -r prompt
      echo '{"id":4,"result":{"stopReason":"end_turn"}}'
      """#]
    let wire = AgentWire(process: process)
    try process.run()
    defer { wire.close(); if process.isRunning { process.terminate() }; process.waitUntilExit() }
    let turn = ACPTurn(wire: wire, emit: { _ in }, provider: .agy)
    func run() throws {
      try turn.run(cwd: FileManager.default.temporaryDirectory, choice: Choice(model: "alpha", effort: "high"),
                   session: nil, prompt: "hi")
    }
    if applied == "high" { try run() }
    else { #expect(throws: AgentFailure.self) { try run() } }
  }
}
