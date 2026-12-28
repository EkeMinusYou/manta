import Foundation
import Testing

@testable import Manta

struct QuotaReaderTests {
  @Test func claudeReadsLocalUsageWithoutStartingAConversation() throws {
    let fixture = try Fixture(
      .claude,
      #"""
      [ "$TZ" = UTC ] && [ "$(/bin/pwd -P)" = "$(cd "$CLAUDE_CONFIG_DIR" && /bin/pwd -P)" ] || exit 2
      [ "$1" = --restricted ] && [ "$2" = --strict-mcp-config ] && [ "$5" = --tools ] && [ -z "$6" ] || exit 3
      [ "$7" = --no-session-persistence ] && [ "${10} ${11} ${12} ${13}" = "--max-turns 0 -p /usage" ] || exit 4
      printf '%s\n' '{"local_command":"usage","is_error":false,"num_turns":0,"result":"Current session: 0% used\nCurrent week (all models): 100% used · resets Jan 4, 2027 at 2pm (UTC)"}'
      """#)
    defer { fixture.remove() }
    let windows = try fixture.read().windows
    #expect(windows.map(\.id) == ["claude/five_hour", "claude/seven_day"])
    #expect(windows.map(\.usedPercent) == [0, 100])
    #expect(windows.map(\.limited) == [false, true])
    #expect(windows.last?.resetsAt == ISO8601DateFormatter().date(from: "2027-01-04T14:00:00Z"))
  }

  @Test func claudeValidatesCommandAndResetTime() throws {
    let json = #"{"local_command":"usage","is_error":false,"num_turns":0,"result":"Current session: 14% used · resets Dec 29 at 1:50am (UTC)"}"#
    let now = try #require(ISO8601DateFormatter().date(from: "2026-12-29T00:00:00Z"))
    let reading = try QuotaReader.claude(Data(json.utf8), now: now)
    #expect(reading.windows.first?.resetsAt == now.addingTimeInterval(6600))
    for (key, value) in [("usage", "help"), ("false", "true"), (":0,", ":1,"), ("14%", "101%")] {
      let invalid = json.replacingOccurrences(of: key, with: value)
      #expect(throws: MantaError.self) { _ = try QuotaReader.claude(Data(invalid.utf8)) }
    }
  }

  @Test func codexReadsOnlyAccountRateLimits() throws {
    let fixture = try Fixture(
      .codex,
      #"""
      [ "$#" -eq 3 ] && [ "$1" = '-c' ] && [ "$2" = 'cli_auth_credentials_store="file"' ] && [ "$3" = 'app-server' ] || exit 2
      [ "$(/bin/pwd -P)" = "$(cd "$CODEX_HOME" && /bin/pwd -P)" ] && [ "$HOME" = "$CODEX_HOME" ] || exit 2
      IFS= read -r message
      case "$message" in *'"method":"initialize"'*) ;; *) exit 2 ;; esac
      printf '%s\n' '{"id":1,"result":{}}'
      IFS= read -r message
      case "$message" in *'"method":"initialized"'*) ;; *) exit 2 ;; esac
      IFS= read -r message
      case "$message" in *'"method":"account/rateLimits/read"'*) ;; *) exit 2 ;; esac
      printf '%s\n' '{"id":2,"result":{"rateLimits":{"limitId":"codex","planType":"plus","primary":{"usedPercent":12,"windowDurationMins":300}}}}'
      """#)
    defer { fixture.remove() }
    let reading = try fixture.read()
    #expect(reading.plan == "plus")
    #expect(reading.windows == [UsageWindow(id: "codex/primary", label: "5時間", usedPercent: 12)])
  }

  @Test func agySeparatesQuotaPoolsAndSkipsDisabledWindows() throws {
    let fixture = try Fixture(
      .agy,
      #"""
      [ "$(/bin/pwd -P)" = "$(cd "$HOME" && /bin/pwd -P)" ] || exit 3
      [ "$AGY_CLI_DISABLE_AUTO_UPDATE" = 'true' ] || exit 4
      if [ "$#" -eq 1 ] && [ "$1" = '--help' ]; then
        printf 'Commands:\n  usage     Show account quota usage\n'
        exit
      fi
      [ "$#" -eq 2 ] && [ "$1" = 'usage' ] && [ "$2" = '--json' ] || exit 2
      printf 'CLI banner\n%s\n' '{"status":"SUCCESS","command":{"name":"usage","data":{"groups":[{"name":"Gemini Models","buckets":[{"id":"gemini-5h","remaining_fraction":0.65,"window":"5h","reset_time":"2030-01-02T03:04:05.123Z"},{"id":"gemini-week","remaining_fraction":1,"window":"weekly","reset_time":"1970-01-01T00:00:00Z"}]},{"name":"Claude and GPT Models","buckets":[{"id":"other-5h","remaining_fraction":0,"window":"5h"},{"id":"other-week","disabled":true,"remaining_fraction":1,"window":"weekly"},{"id":"invalid","remaining_fraction":2,"window":"weekly"}]}]}}}'
      """#)
    defer { fixture.remove() }
    let windows = try fixture.read().windows
    #expect(windows.map(\.group) == ["Gemini Models", "Gemini Models", "Claude and GPT Models"])
    #expect(windows.map(\.label) == ["5時間", "週間", "5時間"])
    #expect(windows.map(\.usedPercent) == [35, 0, 100])
    #expect(windows.map(\.limited) == [false, false, true])
    let reset = try #require(windows.first?.resetsAt)
    #expect(abs(reset.timeIntervalSince1970 - 1_893_553_445.123) < 0.001)
    #expect(windows.dropFirst().allSatisfy { $0.resetsAt == nil })
  }

  @Test func agyDiscoversUsageInStandardErrorHelp() throws {
    let fixture = try Fixture(
      .agy,
      #"""
      if [ "$#" -eq 1 ] && [ "$1" = '--help' ]; then
        printf 'Available subcommands:\n  usage     Show account quota usage\n' >&2
        exit
      fi
      [ "$#" -eq 2 ] && [ "$1" = 'usage' ] && [ "$2" = '--json' ] || exit 2
      printf '%s\n' '{"groups":[{"name":"Gemini Models","buckets":[{"id":"gemini-5h","remaining_fraction":1,"window":"5h"}]}]}' >&2
      printf '%s\n' '{"groups":[{"name":"Gemini Models","buckets":[{"id":"gemini-5h","remaining_fraction":0.68,"window":"5h"}]}]}'
      """#)
    defer { fixture.remove() }
    let windows = try fixture.read().windows
    #expect(windows == [
      UsageWindow(
        id: "Gemini Models/gemini-5h", label: "5時間", group: "Gemini Models", usedPercent: 32)
    ])
  }

  @Test func agyRequiresDedicatedUsageCommand() throws {
    let fixture = try Fixture(
      .agy,
      #"""
      if [ "$#" -eq 1 ] && [ "$1" = '--help' ]; then
        printf '  Use a conversation prompt to read usage.\n'
      else
        printf 'x' > invoked
        exit 1
      fi
      """#)
    defer { fixture.remove() }
    #expect(throws: MantaError.self) { _ = try fixture.read() }
    #expect(
      !FileManager.default.fileExists(
        atPath: fixture.directory.appendingPathComponent("invoked").path))
  }

  @Test func opencodeReadsGoLimitsInTheSelectedAccount() throws {
    let fixture = try Fixture(
      .go,
      #"""
      [ "$#" -eq 4 ] && [ "$1" = 'api' ] && [ "$2" = '--standalone' ] && [ "$3" = 'GET' ] || exit 2
      [ "$4" = '/api/experimental/usage/limits' ]
      [ "$(/bin/pwd -P)" = "$(cd "$HOME" && /bin/pwd -P)" ] && [ "$XDG_DATA_HOME" = "$HOME/data" ] || exit 2
      [ "$XDG_STATE_HOME" = "$HOME/state" ] && [ "$XDG_CONFIG_HOME" = "$HOME/config" ] || exit 2
      printf '%s\n' '{"data":{"go":{"rolling":{"percent":0,"limited":false,"resetsAt":1900000000123},"weekly":{"percent":42.5,"limited":false},"monthly":{"percent":95,"limited":true}}}}'
      """#)
    defer { fixture.remove() }
    let reading = try fixture.read()
    #expect(reading.windows.map(\.label) == ["5時間", "週間", "月間"])
    #expect(reading.windows.map(\.usedPercent) == [0, 42.5, 95])
    #expect(reading.windows.map(\.limited) == [false, false, true])
    let reset = try #require(reading.windows.first?.resetsAt)
    #expect(abs(reset.timeIntervalSince1970 - 1_900_000_000.123) < 0.001)
  }

  @Test func opencodeSignedOutAndMissingGoPlanHaveNoReading() throws {
    for reply in [#"{"data":null}"#, #"{"data":{"zen":{}}}"#] {
      let fixture = try Fixture(.go, "printf '%s\\n' '\(reply)'")
      defer { fixture.remove() }
      #expect(try fixture.read() == UsageReading())
    }
  }

  @Test func commandErrorsNeverExposeCLIOutput() throws {
    let fixture = try Fixture(
      .codex,
      #"""
      printf 'secret-looking-fixture\n' >&2
      exit 1
      """#)
    defer { fixture.remove() }
    do {
      _ = try fixture.read()
      Issue.record("Expected a CLI failure")
    } catch {
      #expect(!error.localizedDescription.contains("secret-looking-fixture"))
    }
  }

  @Test func rejectsOversizeOutput() throws {
    let fixture = try Fixture(.go, "/usr/bin/head -c 1048577 /dev/zero")
    defer { fixture.remove() }
    #expect(throws: MantaError.self) { _ = try fixture.read() }

  }

  @Test func rejectsAccountSymlinksBeforeStartingTheCLI() throws {
    let fixture = try Fixture(
      .go,
      #"""
      printf 'x' > invoked
      printf '%s\n' '{"data":null}'
      """#)
    defer { fixture.remove() }
    let fm = FileManager.default
    let other = fixture.directory.deletingLastPathComponent().appendingPathComponent("other")
    try fm.moveItem(at: fixture.directory, to: other)
    try fm.createSymbolicLink(at: fixture.directory, withDestinationURL: other)
    #expect(throws: MantaError.self) { _ = try fixture.read() }
    #expect(!fm.fileExists(atPath: other.appendingPathComponent("invoked").path))
  }

  private struct Fixture {
    let home: URL
    let account: Account
    let directory: URL
    let executable: URL

    init(_ provider: Provider, _ script: String) throws {
      let fm = FileManager.default
      home = fm.temporaryDirectory.resolvingSymlinksInPath()
        .appendingPathComponent("manta-quota-\(UUID().uuidString)", isDirectory: true)
      account = Account(provider: provider, name: "fixture")
      directory = AgentRun.accountDirectory(account, home: home)
      executable = home.appendingPathComponent("fixture-cli")
      do {
        try fm.createDirectory(at: directory, withIntermediateDirectories: true)
        try ("#!/bin/sh\nset -eu\n" + script + "\n").write(
          to: executable, atomically: true, encoding: .utf8)
        try fm.setAttributes([.posixPermissions: 0o700], ofItemAtPath: executable.path)
      } catch {
        try? fm.removeItem(at: home)
        throw error
      }
    }

    func read() throws -> UsageReading {
      try QuotaReader.read(account, home: home, executable: executable)
    }

    func remove() {
      try? FileManager.default.removeItem(at: home)
    }
  }
}
