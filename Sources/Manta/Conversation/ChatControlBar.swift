import SwiftUI

struct ChatSuggestion: Identifiable, Equatable {
  let command: String
  let group: String
  let summary: String
  var id: String { command }

  static func matches(_ draft: String, _ provider: Provider?, _ skills: [SharedSkill]) -> [Self] {
    guard draft.first == "/", !draft.contains(where: \.isWhitespace) else { return [] }
    var items = [
      ("goal", "目標と完了条件を指定して継続"),
      ("plan", "計画を作成し、承認後に実行"),
      ("compact", "履歴を残して会話を要約"),
      ("context", "コンテキスト使用量を確認"),
      ("queue", "次の依頼として送信")
    ].map { Self(command: $0.0, group: "Manta", summary: $0.1) }
    if provider == .codex {
      items.append(Self(command: "steer", group: "Codex", summary: "応答中に追加指示を送信"))
    }
    items += skills.map {
      Self(command: $0.command, group: ($0.provider?.title ?? "共通") + "スキル", summary: $0.summary)
    }
    return items.filter { $0.command.lowercased().hasPrefix(draft.dropFirst().lowercased()) }
  }
}

struct ChatControlBar: View {
  @EnvironmentObject private var store: Store
  @Environment(\.display) private var display
  let bot: Bot
  private var id: String { bot.id }

  private func action(_ title: String, _ command: String, _ argument: String) -> some View {
    Button(title) {
      store.attempt { try store.command(command, argument: argument, bot: bot) }
    }.mantaButtonStyle(.manta(.link))
  }

  var body: some View {
    Group {
      if let goal = store.library.goals?[id] {
        HStack {
          Image(systemName: "target").foregroundStyle(display.accent.ink)
          Text(goal.waiting == nil || goal.state != .running ? "\(goal.state.rawValue) · \(goal.rounds)回目" : "依頼結果待ち").fixedSize()
          Text(verbatim: goal.task).lineLimit(1).frame(maxWidth: .infinity, alignment: .leading)
            .help(goal.task + "\n" + goal.progress
              + (goal.deadline.map { "\n期限 " + $0.formatted() } ?? "")
              + (goal.tokenLimit.map { "\n\(goal.tokens) / \($0) トークン" } ?? ""))
          if let key = goal.results.last {
            Button("結果") { store.navigate(.request(key)) }.mantaButtonStyle(.manta(.link))
          }
          if goal.state == .running || goal.state == .paused {
            if goal.state == .running { action("一時停止", "/goal", "pause") }
            else { action("再開", "/goal", "resume").disabled(store.busy) }
            action("中止", "/goal", "cancel")
          } else {
            Button { store.library.goals?[id] = nil; store.save() } label: {
              Image(systemName: "xmark")
            }.mantaButtonStyle(PanelButton()).help("目標を閉じる")
          }
        }
        if goal.state == .paused && !goal.progress.isEmpty {
          Text(verbatim: goal.progress).lineLimit(2).foregroundStyle(Color.mantaMuted)
        }
      }
      if let plan = store.library.plans?[id] {
        HStack {
          Button("計画を確認") { store.showMessage(in: id, id: plan.message) }.mantaButtonStyle(.manta(.link))
          Text(verbatim: plan.request).lineLimit(1).frame(maxWidth: .infinity, alignment: .leading)
          action("破棄", "/plan", "cancel")
          action("承認して実行", "/plan", "approve").disabled(store.busy || bot.main != plan.choice)
        }
      }
      if let info = store.commandInfo[id] {
        HStack {
          Text(verbatim: info).lineLimit(2).help(info)
          Spacer()
          Button { store.commandInfo[id] = nil } label: { Image(systemName: "xmark") }
            .mantaButtonStyle(PanelButton()).help("閉じる")
        }
      }
      if store.turns[id]?.steering != nil { Text("追加指示を送信中…") }
    }.font(display.ui(13, .medium))
  }
}
