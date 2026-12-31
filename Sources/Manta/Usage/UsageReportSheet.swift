import Charts
import SwiftUI

struct UsageReportSheet: View {
  @EnvironmentObject private var store: Store
  @ObservedObject var usage: UsageStore
  @State private var period = 7
  @State private var report: UsageReport?
  @State private var failed = false
  @State private var retry = 0

  private struct Request: Equatable {
    let bot: String
    let accounts: [Account]
    let days: Int
    let today: Date
    let turns: [String: TurnUsage]?
    let retry: Int
  }

  var body: some View {
    TimelineView(.periodic(from: .now, by: 60)) { _ in
      let request = Request(bot: store.selected, accounts: store.usageAccounts, days: period,
                            today: Calendar.current.startOfDay(for: .now), turns: usage.turns[store.selected], retry: retry)
      UsageReportView(period: $period, report: report, failed: failed) { retry += 1 }
        .onChange(of: request.accounts) { report = nil }
        .task(id: request) {
          let now = Date(), calendar = Calendar.current
          do {
            let history = try store.history(request.bot)
            let result = try await Task.detached(priority: .userInitiated) {
              let start = UsageReport.start(days: request.days, now: now, calendar: calendar)
              let calls = try history.usageCalls(accounts: request.accounts, since: start)
              return UsageReport(calls: calls, days: request.days, now: now, calendar: calendar)
            }.value
            guard !Task.isCancelled else { return }
            report = result
            failed = false
          } catch {
            guard !Task.isCancelled else { return }
            report = nil
            failed = true
          }
        }
    }
  }
}

private enum ReportFormat {
  static func usd(_ amount: Double) -> String {
    if amount > 0 && amount < 0.01 { return "<$0.01" }
    return amount.formatted(.currency(code: "USD").locale(Locale(identifier: "en_US")))
  }

  static func count(_ value: Double) -> String {
    for (unit, suffix) in [(1e9, "B"), (1e6, "M"), (1e3, "K")] where value >= unit {
      return (value / unit).formatted(.number.precision(.significantDigits(1...3))) + suffix
    }
    return value.formatted(.number.precision(.fractionLength(0)))
  }

  static func price(_ value: UsageTotals) -> String {
    guard value.priced > 0 else { return "—" }
    return usd(value.cost.total) + (value.unpriced > 0 ? "*" : "")
  }

  static func color(_ provider: Provider) -> Color {
    switch provider {
    case .codex: .indigo
    case .claude: .teal
    case .agy: .purple
    case .go: .orange
    }
  }
}

struct UsageReportView: View {
  @EnvironmentObject private var store: Store
  @Environment(\.display) private var display
  @Environment(\.dismiss) private var dismiss
  @Binding var period: Int
  let report: UsageReport?
  var failed = false
  var retry: () -> Void = {}
  @State var tokens = false
  @State var byModel = false
  private typealias F = ReportFormat

  var body: some View {
    GeometryReader { geometry in
      let width = geometry.size.width * 100 / CGFloat(display.uiScale)
      VStack(spacing: 0) {
        HStack(spacing: 14) {
          Text("使用量の推移").font(display.ui(18, .bold)).fixedSize()
          Text(store.bot?.name ?? "").foregroundStyle(Color.mantaMuted).lineLimit(1)
          Spacer(minLength: 0)
          if width >= 660 { controls }
          Button { dismiss() } label: { Image(systemName: "xmark") }
            .mantaButtonStyle(PanelButton()).help("閉じる").accessibilityLabel("閉じる")
            .keyboardShortcut(.cancelAction)
        }.padding(.leading, 24).padding(.trailing, 12).padding(.vertical, 12)
        if width < 660 { HStack { controls }.padding(.bottom, 12) }
        Hairline()
        if failed {
          Spacer()
          Text("使用履歴を読み込めませんでした。")
          Button("再読み込み", action: retry).mantaButtonStyle(.manta(.link))
          Spacer()
        } else if let report {
          if report.providers.isEmpty {
            Spacer()
            Image(systemName: "chart.xyaxis.line").font(.system(size: 32)).foregroundStyle(Color.mantaMuted)
            Text("この期間の使用履歴はありません").font(display.ui(16, .semibold)).padding(.vertical, 10)
            Text("この Bot とワーカーの会話や作業で、CLI がトークン数を返すと\nここに表示されます。更新前の利用は含まれません。")
              .multilineTextAlignment(.center).lineSpacing(4).foregroundStyle(Color.mantaMuted)
            Spacer()
          } else {
            ScrollView {
              VStack(alignment: .leading, spacing: 22) {
                let layout = width < 610 ? AnyLayout(VStackLayout(alignment: .leading, spacing: 20))
                  : AnyLayout(HStackLayout(alignment: .top, spacing: 32))
                layout {
                  summary(report).frame(width: width < 610 ? nil : 255 * CGFloat(display.uiScale) / 100)
                  UsageTrend(report: report, tokens: tokens).id(period)
                }
                if report.summary.total.unpriced > 0 {
                  Text(report.summary.total.priced == 0
                       ? "単価が不明なため推定額を計算できません。トークン数は集計しています。"
                       : "* 単価不明の利用分を除いた推定額です。トークン数には含まれます。")
                    .font(display.ui(12)).foregroundStyle(Color.mantaWarning)
                }
                Hairline()
                totals(report.summary.total, compact: width < 710)
                breakdown(report.summary.total)
                table(report, width: width)
                Text("現在許可しているアカウントで、この Bot とワーカーが使用した分を集計します。API 換算の推定額は実際の請求額と異なります。")
                  .foregroundStyle(Color.mantaMuted).font(display.ui(12)).fixedSize(horizontal: false, vertical: true)
              }.padding(24)
            }
          }
        } else {
          Spacer()
          ProgressView()
          Spacer()
        }
      }
      .onChange(of: report?.providers.isEmpty, initial: true) { old, empty in
        if old != false, empty == false, report?.summary.total.priced == 0 { tokens = true }
      }
      .font(display.ui(13)).monospacedDigit().foregroundStyle(Color.mantaInk)
      .frame(maxWidth: .infinity, maxHeight: .infinity).background(Color.mantaSurface)
    }
  }

  @ViewBuilder private var controls: some View {
    Segments(label: "表示する指標", selection: $tokens, items: [(false, "推定コスト"), (true, "トークン")])
      .frame(width: 184 * CGFloat(display.uiScale) / 100)
    Segments(label: "集計期間", selection: $period, items: [(7, "7日"), (30, "30日"), (90, "90日")])
      .frame(width: 156 * CGFloat(display.uiScale) / 100)
  }

  private func summary(_ report: UsageReport) -> some View {
    let total = report.summary.total
    return VStack(alignment: .leading, spacing: 6) {
      Text(tokens ? F.count(total.tokens.total) : F.price(total))
        .font(display.ui(34, .bold)).lineLimit(1).minimumScaleFactor(0.6)
      Text("\(total.sessions.count) セッション  ·  " + (tokens ? "処理トークン" : "API 換算の推定額"))
        .font(display.ui(12)).foregroundStyle(Color.mantaMuted)
      ForEach(report.providers) { provider in
        if let value = report.summary.providers[provider] {
          let denominator = tokens ? total.tokens.total : total.cost.total
          let numerator = tokens ? value.tokens.total : value.cost.total
          HStack {
            Circle().fill(F.color(provider)).frame(width: 9, height: 9)
            Text(provider.title).fontWeight(.semibold)
            Text("\(value.sessions.count) 件").foregroundStyle(Color.mantaMuted).font(display.ui(11))
              .help("セッション数")
            Spacer(minLength: 4)
            Text(tokens ? F.count(numerator) : F.price(value)).fontWeight(.semibold)
          }.lineLimit(1).minimumScaleFactor(0.8).padding(.top, 14)
          let share = denominator > 0 && (tokens || value.priced > 0)
            ? (numerator / denominator).formatted(.percent.precision(.fractionLength(1))) + "   ·   " : ""
          Text(share + (tokens ? F.price(value) : F.count(value.tokens.total) + " トークン"))
            .padding(.leading, 17).font(display.ui(12)).foregroundStyle(Color.mantaMuted)
        }
      }
    }
  }

  private func totals(_ value: UsageTotals, compact: Bool) -> some View {
    let t = value.tokens
    let saved = value.unknownSavings && value.savings == 0 ? "—" : F.usd(value.savings) + (value.unknownSavings ? "（一部）" : "")
    var items = [("処理トークン", F.count(t.total)), ("キャッシュ読み取り", F.count(t.read)),
                 ("通常入力", F.count(t.input)), ("出力", F.count(t.reasoning + t.output)), ("キャッシュ節約額", saved)]
    if t.write > 0 { items.insert(("キャッシュ書き込み", F.count(t.write)), at: 2) }
    return LazyVGrid(columns: Array(repeating: GridItem(.flexible(), alignment: .leading), count: compact ? 3 : items.count), spacing: 14) {
      ForEach(items, id: \.0) { label, number in
        VStack(alignment: .leading, spacing: 6) {
          Text(label).font(display.ui(12)).foregroundStyle(Color.mantaMuted)
          Text(number).font(display.ui(17, .semibold)).lineLimit(1).minimumScaleFactor(0.7)
        }
      }
    }
  }

  @ViewBuilder private func breakdown(_ value: UsageTotals) -> some View {
    let p = tokens ? value.tokens : value.cost
    let parts: [(String, Double, Color)] = [
      ("通常入力", p.input, .blue), ("キャッシュ読み取り", p.read, .teal), ("キャッシュ書き込み", p.write, .purple),
      ("思考", p.reasoning, .pink), (p.reasoning > 0 ? "その他の出力" : "出力", p.output, .orange),
      ("内訳なし", p.unspecified, .secondary)
    ].filter { $0.1 > 0 }
    if p.total > 0 {
      VStack(alignment: .leading, spacing: 11) {
        Text(tokens ? "種類別のトークン" : "種類別のコスト").font(display.ui(14, .semibold))
        GeometryReader { proxy in
          HStack(spacing: 0) {
            ForEach(parts, id: \.0) { _, amount, color in
              color.frame(width: proxy.size.width * amount / p.total)
            }
          }.clipShape(Capsule())
        }.frame(height: 9)
        LazyVGrid(columns: [GridItem(.adaptive(minimum: 206 * CGFloat(display.uiScale) / 100), alignment: .leading)]) {
          ForEach(parts, id: \.0) { name, amount, color in
            HStack(spacing: 6) {
              RoundedRectangle(cornerRadius: 2).fill(color).frame(width: 9, height: 9)
              Text(name).foregroundStyle(Color.mantaMuted)
              Text(tokens ? F.count(amount) : F.usd(amount))
            }.font(display.ui(12)).help(tokens ? amount.formatted() : F.usd(amount))
          }
        }
      }
    }
  }

  private func table(_ report: UsageReport, width: CGFloat) -> some View {
    let providers = report.providers
    let rows: [(String, UsageBreakdown)] = byModel
      ? report.models.sorted { a, b in
        let lhs = tokens ? a.value.total.tokens.total : a.value.total.cost.total
        let rhs = tokens ? b.value.total.tokens.total : b.value.total.cost.total
        return lhs == rhs ? a.key < b.key : lhs > rhs
      }.map { ($0.key.isEmpty ? "モデル不明" : $0.key, $0.value) }
      : report.dates.reversed().compactMap { date in
        report.days[date].map { (date.formatted(.dateTime.locale(Locale(identifier: "ja_JP")).month().day()), $0) }
      }
    let scale = CGFloat(display.uiScale) / 100
    let usable = width - 48 / scale
    let fixed: CGFloat = byModel ? 370 : 300
    let column = min(110, max(76, (usable - fixed) / CGFloat(providers.count) - 8))
    let minWidth = fixed + CGFloat(providers.count) * (column + 8)
    return VStack(spacing: 8) {
      HStack {
        Text("内訳").font(display.ui(15, .semibold))
        Spacer()
        Segments(label: "内訳", selection: $byModel, items: [(true, "モデル"), (false, "日別")])
          .frame(width: 144 * CGFloat(display.uiScale) / 100)
      }
      let content = VStack(spacing: 0) {
        row(byModel ? "モデル" : "日付", nil, providers, column)
        ForEach(rows.indices, id: \.self) { index in
          Hairline()
          row(rows[index].0, rows[index].1, providers, column)
        }
      }
      if usable + 1 < minWidth {
        ScrollView(.horizontal) { content.frame(width: minWidth * scale) }
      } else {
        content
      }
    }
  }

  private func row(_ label: String, _ group: UsageBreakdown?, _ providers: [Provider], _ column: CGFloat) -> some View {
    let scale = CGFloat(display.uiScale) / 100
    return HStack(spacing: 8) {
      Text(label).frame(maxWidth: .infinity, alignment: .leading).truncationMode(.middle).help(label)
      ForEach(providers) { provider in
        let value = group?.providers[provider]
        Text(group == nil ? provider.title : value.map { tokens ? F.count($0.tokens.total) : F.price($0) } ?? "—")
          .frame(width: column * scale, alignment: .trailing).foregroundStyle(Color.mantaMuted)
      }
      Text(group.map { F.price($0.total) } ?? "推定コスト")
        .fontWeight(!tokens && group != nil ? .semibold : .regular)
        .frame(width: 102 * scale, alignment: .trailing)
      Text(group.map { F.count($0.total.tokens.total) } ?? "トークン")
        .fontWeight(tokens && group != nil ? .semibold : .regular)
        .frame(width: 92 * scale, alignment: .trailing)
        .help(group?.total.tokens.total.formatted() ?? "処理トークン")
    }.foregroundStyle(group == nil ? Color.mantaMuted : Color.mantaInk)
      .lineLimit(1).minimumScaleFactor(0.78).frame(minHeight: 36 * scale)
  }
}

private struct UsageTrend: View {
  @Environment(\.display) private var display
  let report: UsageReport
  let tokens: Bool
  @State private var selected: Int?
  private typealias F = ReportFormat

  private func amount(_ provider: Provider, _ index: Int) -> Double? {
    guard let value = report.days[report.dates[index]]?.providers[provider] else { return 0 }
    return tokens ? value.tokens.total : value.priced == 0 ? nil : value.cost.total
  }

  var body: some View {
    let providers = report.providers.filter { tokens || (report.summary.providers[$0]?.priced ?? 0) > 0 }
    let last = report.dates.count - 1
    VStack(alignment: .leading, spacing: 12) {
      Text(tokens ? "1日ごとの処理トークン" : "1日ごとの推定コスト").font(display.ui(14, .semibold))
      if providers.isEmpty {
        Text("推定コストを表示できるモデルがありません。")
          .foregroundStyle(Color.mantaMuted).frame(maxWidth: .infinity, minHeight: 185)
      } else {
        Chart {
          ForEach(providers) { provider in
            ForEach(report.dates.indices, id: \.self) { index in
              if let y = amount(provider, index) {
                AreaMark(x: .value("日", index), y: .value("使用量", y),
                         series: .value("CLI", provider.title), stacking: .unstacked)
                  .interpolationMethod(.monotone)
                  .foregroundStyle(F.color(provider).opacity(0.11))
                LineMark(x: .value("日", index), y: .value("使用量", y), series: .value("CLI", provider.title))
                  .interpolationMethod(.monotone).foregroundStyle(F.color(provider))
              }
            }
          }
          if let selected, report.dates.indices.contains(selected) {
            RuleMark(x: .value("日", selected)).foregroundStyle(Color.mantaMuted)
              .annotation(position: .top, overflowResolution: .init(x: .fit(to: .chart), y: .fit(to: .chart))) {
                VStack(alignment: .leading, spacing: 5) {
                  Text(report.dates[selected], format: .dateTime.month().day()).bold()
                  ForEach(providers) { provider in
                    let value = amount(provider, selected)
                    Text(provider.title + "   " + (value.map { tokens ? F.count($0) : F.usd($0) } ?? "—"))
                  }
                }.font(display.ui(12)).padding(10).background(Color.mantaCard, in: RoundedRectangle(cornerRadius: 8))
                  .shadow(color: .black.opacity(0.12), radius: 6)
              }
          }
        }
        .chartXScale(domain: 0...last)
        .chartXAxis {
          AxisMarks(values: [0, last / 2, last]) { value in
            if let index = value.as(Int.self) {
              AxisValueLabel(anchor: index == 0 ? .topLeading : index == last ? .topTrailing : .top) {
                Text(report.dates[index], format: .dateTime.month(.defaultDigits).day())
              }
            }
          }
        }
        .chartYAxis {
          AxisMarks(position: .leading, values: .automatic(desiredCount: 4)) { value in
            AxisGridLine()
            if let amount = value.as(Double.self) {
              AxisValueLabel { Text(tokens ? F.count(amount) : F.usd(amount)) }
            }
          }
        }
        .chartOverlay { proxy in
          GeometryReader { geo in
            Color.clear.contentShape(Rectangle()).onContinuousHover { phase in
              if case .active(let location) = phase, let plot = proxy.plotFrame,
                 geo[plot].contains(location) {
                selected = proxy.value(atX: location.x - geo[plot].minX, as: Int.self)
              } else { selected = nil }
            }
          }
        }.frame(height: 196)
      }
    }
  }
}
