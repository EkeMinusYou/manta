import SwiftUI

struct UsageBar: View {
  private enum Format { case meters, values, short }

  @EnvironmentObject private var store: Store
  @Environment(\.display) private var display
  @ObservedObject var usage: UsageStore
  let accounts: [Account]
  let available: CGSize
  @State private var showingReport = false
  @State private var selected: Account?
  @State private var now = Date()

  var body: some View {
    let rows = accounts.map {
      UsageSummary(account: $0, usage: usage, botID: store.selected, at: now)
    }
    let loading = rows.contains { $0.quota.loading }
    VStack(spacing: 0) {
      Hairline()
      HStack(spacing: 10) {
        Button {
          selected = accounts.first
        } label: {
          HStack(spacing: 6) {
            Image(systemName: "chart.bar.fill").foregroundStyle(display.accent.ink)
            Text("使用量").font(display.ui(12, .semibold)).foregroundStyle(Color.mantaInk)
            Image(systemName: "chevron.up").font(display.ui(10))
          }.fixedSize()
        }
        .mantaButtonStyle(PanelButton())
        .help("使用量の内訳を開く")
        .mantaPopover(item: $selected, arrowEdge: .bottom) { account in
          UsageDetails(usage: usage, accountID: account.id)
        }
        Button {
          showingReport = true
        } label: {
          HStack(spacing: 5) {
            Image(systemName: "chart.xyaxis.line")
            Text("推移")
          }.fixedSize()
        }
        .mantaButtonStyle(PanelButton()).help("トークンと推定コストの推移を開く")
        .mantaSheet(isPresented: $showingReport) {
          UsageReportSheet(usage: usage)
            .frame(width: min(960, available.width - 32), height: min(780, available.height - 48))
        }
        Hairline(vertical: true).frame(height: 16)
        if let first = rows.first {
          ViewThatFits(in: .horizontal) {
            summaries(rows, format: .meters)
            summaries(rows, format: .values)
            HStack(spacing: 10) {
              ViewThatFits(in: .horizontal) {
                summaries([first], format: .meters)
                summaries([first], format: .values)
                summaries([first], format: .short)
                condensed(first)
              }
              if rows.count > 1 {
                Button("ほか \(rows.count - 1) 件") { selected = rows[1].account }
                  .mantaButtonStyle(.manta(.link)).fixedSize()
              }
            }
          }
          Spacer(minLength: 0)
          ViewThatFits(in: .horizontal) {
            if let tokens = first.turn?.tokens, let input = tokens.input, let output = tokens.output
            {
              HStack(spacing: 14) {
                Text("入力  \(input.formatted())")
                Text("出力  \(output.formatted())")
                if first.quota.updatedAt != nil { Hairline(vertical: true).frame(height: 16) }
                updated(first)
              }.fixedSize()
            }
            updated(first).fixedSize()
            Color.clear.frame(width: 0)
          }
          .layoutPriority(-1)
          .foregroundStyle(Color.mantaMuted)
        }
        Button {
          Task { await store.refreshUsage(force: true) }
        } label: {
          if loading {
            ProgressView().controlSize(.small)
          } else {
            Image(systemName: "arrow.clockwise")
          }
        }
        .mantaButtonStyle(PanelButton()).disabled(loading)
        .accessibilityLabel("使用量を更新").help("使用量を更新")
      }
      .font(display.ui(12, .medium)).monospacedDigit().lineLimit(1)
      .padding(.horizontal, 14).frame(height: 35)
    }
    .background(Color.mantaInspector)
    .onChange(of: accounts) { selected = nil }
    .task(id: accounts) {
      guard store.readUsage != nil else { return }
      while !Task.isCancelled {
        now = Date()
        await store.refreshUsage()
        now = Date()
        try? await Task.sleep(for: .seconds(30))
      }
    }
  }

  @ViewBuilder
  private func updated(_ summary: UsageSummary) -> some View {
    if let date = summary.quota.updatedAt {
      Text(date, format: .dateTime.hour().minute()) + Text(" 更新")
    }
  }

  private func condensed(_ summary: UsageSummary) -> some View {
    Button {
      selected = summary.account
    } label: {
      HStack(spacing: 10) {
        AgentIcon(provider: summary.account.provider, size: 14)
        Text(summary.account.usageLabel(in: accounts)).truncationMode(.middle).frame(maxWidth: 160)
        if let status = summary.status {
          Text(status).foregroundStyle(Color.mantaWarning)
        }
        if let window = summary.groups.flatMap(\.windows).max(by: {
          ($0.usedPercent ?? -1) < ($1.usedPercent ?? -1)
        }) {
          Text([window.group, window.label].compactMap { $0 }.joined(separator: " · "))
            .lineLimit(1)
          Text(window.percentText).fontWeight(.semibold)
            .foregroundStyle(window.caution ? Color.mantaWarning : Color.mantaInk).fixedSize()
          Image(systemName: "ellipsis")
        }
      }.font(display.ui(12))
    }.mantaButtonStyle(PanelButton()).help(summary.account.usageLabel(in: accounts) + " のすべての使用枠を表示")
  }

  private func summaries(_ rows: [UsageSummary], format: Format) -> some View {
    let detailed = format == .meters
    return HStack(spacing: 12) {
      ForEach(rows) { summary in
        if summary.id != rows.first?.id {
          Hairline(vertical: true).frame(height: 16)
        }
        Button {
          selected = summary.account
        } label: {
          HStack(spacing: detailed ? 15 : format == .short ? 6 : 9) {
            AgentIcon(provider: summary.account.provider, size: 14)
            Text(summary.account.usageLabel(in: accounts))
              .font(display.ui(12, .semibold))
              .frame(maxWidth: detailed ? 200 : 155, alignment: .leading)
              .truncationMode(.middle)
            if let status = summary.status {
              HStack(spacing: 5) {
                if summary.problem != nil { Image(systemName: "exclamationmark.triangle") }
                Text(status)
              }
              .foregroundStyle(summary.problem == nil ? Color.mantaMuted : Color.mantaWarning)
              .fixedSize()
            }
            ForEach(summary.groups) { group in
              if let title = group.title {
                Text(title).font(display.ui(12, .semibold)).foregroundStyle(Color.mantaMuted)
                  .frame(maxWidth: 120).truncationMode(.middle)
              }
              ForEach(group.windows) { window in
                HStack(spacing: detailed ? 7 : 4) {
                  Text(format == .short ? window.shortLabel : window.label)
                    .foregroundStyle(Color.mantaMuted).frame(maxWidth: 100)
                  if detailed, let percent = window.usedPercent {
                    UsageMeter(percent: percent, caution: window.caution)
                      .frame(width: 46, height: 5)
                  }
                  Text(window.percentText).fontWeight(.semibold)
                    .foregroundStyle(window.caution ? Color.mantaWarning : Color.mantaInk)
                }.fixedSize()
                  .help(
                    [group.title, window.label, window.percentText, window.resetText]
                      .compactMap { $0 }.joined(separator: " · "))
              }
            }
          }
          .font(display.ui(12)).foregroundStyle(Color.mantaInk)
          .fixedSize().contentShape(Rectangle())
        }
        .mantaButtonStyle(PanelButton()).help(summary.account.usageLabel(in: accounts) + " の内訳を開く")
      }
    }.fixedSize()
  }
}

struct UsageMeter: View {
  @Environment(\.display) private var display
  let percent: Double
  var caution = false

  var body: some View {
    Capsule().fill(Color.mantaMuted.opacity(0.19))
      .overlay(alignment: .leading) {
        GeometryReader { geometry in
          Capsule().fill(caution ? Color.mantaWarning : display.accent.ink)
            .frame(width: geometry.size.width * min(1, max(0, percent / 100)))
        }
      }
      .accessibilityHidden(true)
  }
}
