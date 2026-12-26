import SwiftUI

struct UsageDetails: View {
  @EnvironmentObject private var store: Store
  @Environment(\.display) private var display
  @Environment(\.dismiss) private var dismiss
  @ObservedObject var usage: UsageStore
  @State var accountID: String
  @State private var console: CLILink?
  @State private var linkError: String?

  var body: some View {
    let accounts = store.usageAccounts
    if let account = accounts.first(where: { $0.id == accountID }) {
      let summary = UsageSummary(
        account: account, usage: usage, botID: store.selected, at: Date())
      VStack(spacing: 0) {
        HStack {
          Text("使用量の内訳").font(display.ui(17, .bold)).accessibilityAddTraits(.isHeader)
          Spacer()
          Button {
            dismiss()
          } label: {
            Image(systemName: "xmark")
          }
          .mantaButtonStyle(PanelButton()).help("閉じる").accessibilityLabel("閉じる")
        }
        .padding(.leading, 22).padding(.trailing, 12).padding(.top, 12)
        HStack(spacing: 12) {
          if accounts.count > 1 {
            ChoiceMenu(
              label: "使用量を表示するアカウント", selection: $accountID,
              options: accounts.map(DropdownOption.account), style: .inline)
          } else {
            Text(account.label)
          }
          Spacer(minLength: 0)
          if let plan = summary.quota.reading.plan, !plan.isEmpty {
            Text(plan.capitalized).foregroundStyle(Color.mantaMuted)
              .font(display.ui(13, .medium)).layoutPriority(1)
          }
        }
        .font(display.ui(14, .bold)).lineLimit(1).truncationMode(.middle)
        .help(account.label).frame(minHeight: 27)
        .padding(.horizontal, 22).padding(.top, 6).padding(.bottom, 16)
        ScrollView {
          VStack(alignment: .leading, spacing: summary.groups.count > 1 ? 12 : 20) {
            if summary.problem != nil, store.canReplaceLegacyGo(account), let console, let bot = store.bot {
              VStack(alignment: .leading, spacing: 9) {
                Text("旧設定で使用量を取得できません。").foregroundStyle(Color.mantaWarning)
                Text(verbatim: console.label).font(display.ui(14, .semibold))
                Text("この Bot の Go 利用許可を上のログインに切り替え、OpenCode と設定・履歴を共有します。")
                  .foregroundStyle(Color.mantaMuted).fixedSize(horizontal: false, vertical: true)
                Button("\(bot.name) でこのログインを使う") {
                  do {
                    try store.replaceLegacyGo(account, for: bot.id, with: console)
                    dismiss()
                  } catch { linkError = error.localizedDescription }
                }.mantaButtonStyle(.manta(.primary))
                if let linkError { Text(linkError).foregroundStyle(Color.mantaWarning) }
              }.font(display.ui(13))
            } else {
              limits(summary)
            }
            if let turn = summary.turn {
              Hairline()
              metrics(turn)
            }
          }
          .frame(maxWidth: .infinity, alignment: .leading)
          .padding(.horizontal, 22).padding(.top, 8).padding(.bottom, 20)
        }.id(account.id)
        Hairline()
        HStack {
          Button {
            dismiss()
            store.openSettings(.accounts)
          } label: {
            Label("アカウント設定", systemImage: "gearshape")
          }
          Spacer()
          if account.provider != .claude {
            Button {
              Task { await store.refreshUsage(accountID: account.id, force: true) }
            } label: {
              if summary.quota.loading {
                ProgressView().controlSize(.small)
              } else {
                Label(summary.problem == nil ? "更新" : "再試行", systemImage: "arrow.clockwise")
              }
            }.disabled(summary.quota.loading)
          }
        }.mantaButtonStyle(.manta(.link)).padding(.horizontal, 16).frame(height: 56)
      }
      .task(id: account.id) {
        console = nil
        linkError = nil
        guard account.provider == .go, account.link == nil else { return }
        #if MANTA_PREVIEW
        console = CLILink(provider: .go, directory: URL(fileURLWithPath: "/example"),
                          subject: "console:demo", label: "work@example.com · Studio")
        #else
        let result = await Task.detached(priority: .utility) { CLIAccounts.openCodeConsole() }.value
        if !Task.isCancelled { console = result }
        #endif
      }
      .monospacedDigit()
      .frame(width: 400, height: height(summary))
      .background(Color.mantaSurface)
    }
  }

  private func height(_ summary: UsageSummary) -> CGFloat {
    if summary.problem != nil, console != nil, store.canReplaceLegacyGo(summary.account) {
      return summary.turn == nil ? 366 : 452
    }
    if summary.groups.count > 1 { return 456 }
    if summary.turn != nil { return 452 }
    let count = summary.groups.first?.windows.count ?? 0
    let contents = CGFloat(max(count, 1)) * 54
    let warning: CGFloat = summary.problem != nil && count > 0 ? 80 : 0
    return min(452, 170 + (contents + warning) * CGFloat(display.uiScale) / 100)
  }

  @ViewBuilder private func limits(_ summary: UsageSummary) -> some View {
    if let problem = summary.problem {
      Label(problem, systemImage: "exclamationmark.triangle")
        .foregroundStyle(Color.mantaWarning).font(display.ui(13, .medium))
        .fixedSize(horizontal: false, vertical: true)
      if let date = summary.quota.updatedAt {
        Text("前回取得した値（\(date, format: .dateTime.month().day().hour().minute())）")
          .font(display.ui(12)).foregroundStyle(Color.mantaMuted)
      }
    } else if summary.groups.isEmpty && summary.quota.reading.credits == nil {
      Text(
        summary.account.provider == .claude
          ? "Claude Code が会話や作業中に通知した使用枠を表示します。"
          : summary.quota.loading ? "使用量を取得しています…" : "最新の使用量を確認してください。"
      )
      .font(display.ui(13)).lineSpacing(4).foregroundStyle(Color.mantaMuted)
      .fixedSize(horizontal: false, vertical: true)
    }
    let inline = summary.groups.count > 1
    ForEach(summary.groups) { group in
      VStack(alignment: .leading, spacing: inline ? 7 : 20) {
        if let title = group.title {
          Text(title).font(display.ui(14, .bold)).foregroundStyle(display.accent.ink)
            .accessibilityAddTraits(.isHeader)
        }
        ForEach(group.windows) { window in
          VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 10) {
              Text(window.label).font(display.ui(14, .semibold))
                .frame(minWidth: inline ? 42 : 78, alignment: .leading)
              if inline, let percent = window.usedPercent {
                UsageMeter(percent: percent, caution: window.caution).frame(
                  width: display.uiScale > 100 ? 38 : 66, height: 5)
              }
              if !inline, let reset = window.resetText {
                Text(reset).font(display.ui(12)).foregroundStyle(Color.mantaMuted)
              }
              if !inline { Spacer(minLength: 0) }
              Text(window.percentText)
                .font(display.ui(14, .bold))
                .foregroundStyle(window.caution ? Color.mantaWarning : Color.mantaInk)
                .fixedSize()
              if inline {
                Spacer(minLength: 0)
                if let reset = window.resetText {
                  Text(reset).font(display.ui(12)).foregroundStyle(Color.mantaMuted)
                    .multilineTextAlignment(.trailing)
                }
              }
            }
            if !inline, let percent = window.usedPercent {
              UsageMeter(percent: percent, caution: window.caution).frame(height: 6)
            }
          }.accessibilityElement(children: .combine)
        }
      }
    }
    if let credits = summary.quota.reading.credits {
      HStack {
        Text("クレジット残高").foregroundStyle(Color.mantaMuted)
        Spacer()
        Text(credits)
      }.font(display.ui(13, .medium))
    }
  }

  private func metrics(_ turn: TurnUsage) -> some View {
    let tokens = turn.tokens
    let job = store.jobs.first { $0.id == turn.jobID }
    return VStack(alignment: .leading, spacing: 14) {
      HStack {
        Text("直近のトークン").font(display.ui(14, .bold))
        if turn.jobID != nil {
          Text(job?.project.name ?? "作業").font(display.ui(12))
            .foregroundStyle(Color.mantaMuted).lineLimit(1).truncationMode(.middle)
        }
        Spacer(minLength: 0)
        Text(turn.date, format: .dateTime.hour().minute())
          .font(display.ui(12)).foregroundStyle(Color.mantaMuted)
      }
      Grid(horizontalSpacing: 24, verticalSpacing: 10) {
        if tokens.input != nil || tokens.output != nil {
          GridRow {
            metric("入力", tokens.input)
            metric("出力", tokens.output)
          }
        }
        if tokens.cacheRead != nil || tokens.cacheWrite != nil {
          GridRow {
            metric("キャッシュ読込", tokens.cacheRead)
            metric("キャッシュ書込", tokens.cacheWrite)
          }
        }
      }
      if let used = tokens.contextUsed, let limit = tokens.contextLimit, limit > 0 {
        VStack(spacing: 8) {
          HStack {
            Text("コンテキスト").foregroundStyle(Color.mantaMuted)
            Spacer()
            Text("\(used.formatted()) / \(limit.formatted())")
          }.font(display.ui(13))
          UsageMeter(percent: Double(used) * 100 / Double(limit)).frame(height: 5)
        }
      }
    }
  }

  private func metric(_ title: String, _ value: Int?) -> some View {
    HStack(spacing: 4) {
      Text(title).foregroundStyle(Color.mantaMuted)
      Spacer(minLength: 0)
      Text(value?.formatted() ?? "—").fixedSize()
    }.font(display.ui(13))
  }
}
