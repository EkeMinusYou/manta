import Foundation
import Testing

@testable import Manta

@MainActor
struct StreamingTextTests {
  @Test func suppressesDirectiveEvenWhenPrefixAndPayloadArriveSeparately() {
    let store = Store(
      home: FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString),
      executable: { _ in nil })
    let id = "test-bot"
    store.selected = id
    let turn = Turn(botID: id, jobID: nil, scheduled: nil)
    store.turns[id] = turn

    store.receive(.text("回答です。\n"), key: id, nonce: turn.nonce)
    let pieces = turn.prefix.map(String.init) + [#"{"remember":"決定事項","#, "\"source\":\"example\"}"]
    for piece in pieces {
      store.receive(.text(piece), key: id, nonce: turn.nonce)
      #expect(store.streaming == "回答です。")
    }
    store.receive(.text("\n\n続きです。"), key: id, nonce: turn.nonce)
    #expect(store.streaming == "回答です。\n\n続きです。")
    let result = store.turns[id]?.parse()
    #expect(result?.0 == "回答です。\n\n続きです。")
    #expect(result?.1.count == 1)
    #expect(result?.1.first?.remember == "決定事項")
    #expect(result?.1.first?.source == "example")
  }

  @Test func preservesTextAcrossChunkBoundaries() {
    var turn = Turn(botID: "test-bot", jobID: nil, scheduled: nil)
    let prefix = turn.prefix
    let text = """
      \(prefix){"source":"example"}

      てすと \(prefix) は行の途中
      \(prefix){"remember":"保存"}
      MANTA は通常の文。
      カ\u{3099}と🏳️‍🌈と\r
      最後
      """
    let expected = "\nてすと \(prefix) は行の途中\nMANTA は通常の文。\nカ\u{3099}と🏳️‍🌈と\r\n最後"
    let scalars = text.unicodeScalars.map(String.init)
    for stride in [1, 2, 3, 7, 19, 73] {
      turn.output = ""
      for start in Swift.stride(from: 0, to: scalars.count, by: stride) {
        turn.appendOutput(scalars[start..<min(start + stride, scalars.count)].joined())
      }
      #expect(Array(turn.visibleOutput.utf8) == Array(expected.utf8))
      #expect(Array(turn.output.utf8) == Array(text.utf8))
      #expect(turn.parse().1.count == 2)
    }
  }

  @Test func restoresTheBufferedPrefixWhenTheLineIsOrdinaryText() {
    var turn = Turn(botID: "test-bot", jobID: nil, scheduled: nil)
    turn.output = "はじめ\r\n\nMANTA["
    #expect(turn.visibleOutput == "はじめ\r\n")
    turn.appendOutput("見出し\nMANTA\n")
    #expect(turn.visibleOutput == "はじめ\r\n\nMANTA[見出し\nMANTA\n")
    turn.output = "別の応答"
    #expect(turn.visibleOutput == "別の応答")
  }

  @Test func keepsWorkerTextAsWritten() {
    var worker = Turn(botID: "test-bot", jobID: "job", scheduled: nil)
    let text = worker.prefix + " " + "ワーカーのログ"
    worker.appendOutput(text)
    #expect(worker.visibleOutput == text)
    #expect(worker.output == text)
  }
}
