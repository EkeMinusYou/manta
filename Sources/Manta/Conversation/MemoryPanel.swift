import SwiftUI

struct MemoryPanel: View {
  @Environment(\.display) private var display
  @EnvironmentObject private var store: Store
  let bot: Bot
  @State private var editing: NoteEditor.Target?
  @State private var removing: Removal?
  @State private var showUpkeep = false
  @State private var showResult = false
  @State private var hasMore = false

  private struct Removal {
    let section: MemorySection
    let baseline: String
    let generation: Int
  }

  var body: some View {
    VStack(spacing: 0) {
      ScrollView {
        LazyVStack(alignment: .leading, spacing: 0) {
          InspectorHeading(title: "人格と記憶", action: "記憶を追加") { edit(.append) }
            .padding(.horizontal, -4).padding(.bottom, 16)
          HStack {
            Text("人格  SOUL.md")
            Spacer()
            Button {
              edit(.soul)
            } label: {
              Image(systemName: "pencil")
            }
            .mantaButtonStyle(PanelButton()).accessibilityLabel("人格を編集").help("人格を編集")
            .padding(.trailing, -6)
          }.padding(.bottom, 5)
            .font(display.ui(12, .bold)).foregroundStyle(Color.mantaMuted)
          if store.soul.isEmpty {
            Text("Bot の役割や振る舞いを設定できます。")
              .lineSpacing(5).foregroundStyle(Color.mantaMuted)
          } else {
            MessageBody(text: store.soul)
          }
          Hairline().padding(.top, 26).padding(.bottom, 24)
          HStack {
            Text("長期記憶  MEMORY.md").font(display.ui(12, .bold)).foregroundStyle(Color.mantaMuted)
            Spacer()
            Button("全文を編集") { edit(.memory) }.mantaButtonStyle(.manta(.link))
              .accessibilityLabel("長期記憶の全文を編集")
          }.padding(.bottom, 18)
          if store.memorySections.isEmpty {
            Text("会話を通して覚えた好みや決定がここに残ります。")
              .lineSpacing(5).foregroundStyle(Color.mantaMuted)
            Button("記憶を追加…") { edit(.append) }.mantaButtonStyle(.manta(.secondary)).padding(.top, 16)
          }
          ForEach(store.memorySections) { section in
            row(section)
            Hairline().padding(.top, 13).padding(.bottom, 23)
          }
          if !store.memoryReview.patterns.isEmpty { patterns }
        }.padding(.horizontal, 21).padding(.top, 20)
      }
      .onScrollGeometryChange(for: Bool.self) { geometry in
        geometry.visibleRect.maxY + 1 < geometry.contentSize.height
      } action: { _, more in
        hasMore = more
      }
      upkeep.overlay(alignment: .top) { if hasMore { Hairline() } }
    }
    .mantaSheet(item: $editing) { target in
      NoteEditor(target: target, initial: target.isSoul ? store.soul : store.memory)
    }
    .mantaDialog(item: $removing) { selected in
      MantaDialog(title: "この記憶を削除しますか？", icon: "trash", subject: selected.section.itemText,
        message: "元の会話は履歴に残ります。", confirm: .init("削除", destructive: true) {
          do {
            if selected.section.supplemental, let version = selected.section.version {
              store.adjustMemory(.revise(version.id, nil), generation: selected.generation)
            } else {
              let updated = try MemoryChange.remove(selected.section).applied(to: selected.baseline)
              store.saveNote(updated, isSoul: false, baseline: selected.baseline)
            }
          } catch { store.error = error.localizedDescription }
          if store.error != nil { store.refreshNotes() }
        })
    }
  }

  private func row(_ section: MemorySection) -> some View {
    VStack(alignment: .leading, spacing: 11) {
      if let version = section.version {
        if section.supplemental {
          Text(period(version)).font(display.ui(12, .bold)).foregroundStyle(Color.mantaMuted)
        }
        if let scope = version.scope {
          Text(URL(fileURLWithPath: scope).lastPathComponent)
            .font(display.ui(12, .medium)).foregroundStyle(Color.mantaMuted).help(scope)
        }
        if version.disputed {
          Text("確認が必要です").font(display.ui(13, .bold)).foregroundStyle(Color.mantaWarning)
          if let id = version.counterexample {
            Button("食い違う発言を確認") { store.reveal(id) }.mantaButtonStyle(.manta(.link))
          }
          Button("この内容で確定") {
            store.adjustMemory(.confirm(version.id), generation: store.memoryReview.generation)
          }.mantaButtonStyle(.manta(.link)).disabled(store.busy)
        }
      }
      MessageBody(text: section.itemText ?? section.text).padding(.trailing, 16)
      HStack {
        if let source = section.source {
          Button {
            store.reveal(source.id)
          } label: {
            HStack(spacing: 4) {
              Text(source.date, format: .dateTime.month().day()) + Text("の会話")
              Image(systemName: "arrow.up.right")
            }.font(display.ui(12, .medium))
          }.mantaButtonStyle(.manta(.link)).padding(.leading, -5)
        }
        if let reason = section.version?.evidence.compactMap(\.reason).first, reason != section.source?.id {
          Button { store.reveal(reason) } label: {
            HStack(spacing: 4) {
              Text("理由の会話")
              Image(systemName: "arrow.up.right")
            }.font(display.ui(12, .medium))
          }.mantaButtonStyle(.manta(.link))
        }
        Spacer(minLength: 0)
        DropdownButton(label: "記憶の操作", value: "", style: .more) { _ in
          DropdownList(
            options: MemoryAction.options(isItem: section.itemText != nil, busy: store.busy),
            width: max(246, 2.35 * CGFloat(display.uiScale))
          ) { action in
            switch action {
            case .edit: edit(.item(section))
            case .copy: CopyButton.copy(section.itemText ?? section.text)
            case .editAll: edit(.memory)
            case .remove:
              if !store.busy { removing = Removal(section: section, baseline: store.memory, generation: store.memoryReview.generation) }
            }
          }
        }
      }
    }
  }

  private func period(_ item: MemoryVersion) -> String {
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = TimeZone(identifier: item.zone) ?? .current
    let formatter = DateFormatter()
    formatter.timeZone = calendar.timeZone
    formatter.dateFormat = "yyyy年M月d日"
    let first = formatter.string(from: item.start)
    guard let end = item.end else { return first + "から" }
    let last = formatter.string(from: end.addingTimeInterval(-1))
    return (first == last ? first : first + "〜" + last) + "だけ"
  }

  private var patterns: some View {
    VStack(alignment: .leading, spacing: 12) {
      Text("会話から推測した好み").font(display.ui(13, .bold)).foregroundStyle(Color.mantaMuted)
      ForEach(store.memoryReview.patterns) { pattern in
        Text(verbatim: pattern.body).font(display.ui(14, .medium)).fixedSize(horizontal: false, vertical: true)
        ForEach(pattern.evidence) { item in
          if let source = item.evidence.first {
            Button { store.reveal(source.decision) } label: {
              Label(item.body, systemImage: "arrow.up.right")
                .font(display.ui(13)).multilineTextAlignment(.leading)
            }.mantaButtonStyle(.manta(.link))
          }
        }
        Button("この推測を使わない") {
          store.adjustMemory(.reject(pattern.id), generation: store.memoryReview.generation)
        }.mantaButtonStyle(.manta(.secondary)).disabled(store.busy)
        Hairline().padding(.vertical, 10)
      }
    }
  }

  private func edit(_ target: NoteEditor.Target) {
    let before = store.memory
    store.refreshNotes()
    if case .item = target, before != store.memory {
      store.error = "記憶を読み直しました。編集する項目をもう一度選んでください。"
    } else if store.error == nil {
      editing = target
    }
  }

  private var cadence: String {
    switch bot.upkeepDays {
    case 0: "無効"
    case 1: "毎日  3:00"
    case 7: "毎週  3:00"
    default: "\(bot.upkeepDays) 日ごと  3:00"
    }
  }

  private var upkeep: some View {
    VStack(alignment: .leading, spacing: 9) {
      Button {
        showUpkeep = true
      } label: {
        HStack(alignment: .top, spacing: 10) {
          Image(systemName: "sparkles").foregroundStyle(display.accent.ink).frame(width: 17)
          VStack(alignment: .leading, spacing: 8) {
            Text("記憶の定期整理").font(display.ui(14, .bold))
            Text(cadence).font(display.ui(13)).foregroundStyle(Color.mantaMuted)
          }
          Spacer()
          Image(systemName: "slider.horizontal.3").foregroundStyle(Color.mantaMuted)
            .frame(width: 30, height: 24)
        }.contentShape(Rectangle())
      }.mantaButtonStyle(.plain).help("整理の頻度を設定").accessibilityHint("整理の頻度を設定")
        .mantaPopover(isPresented: $showUpkeep) { UpkeepOptions(bot: bot) }
      if store.upkeepResult.isEmpty {
        Button("今すぐ整理") { store.tidy() }.mantaButtonStyle(.manta(.link)).padding(.leading, 22)
      } else {
        Button("前回の整理結果を見る") { showResult = true }
          .mantaButtonStyle(.manta(.link)).padding(.leading, 22)
          .mantaPopover(isPresented: $showResult) {
            Text(store.upkeepResult).font(display.ui(14)).lineSpacing(5)
              .textSelection(.enabled).padding(20).frame(width: 305)
          }
      }
    }.padding(.horizontal, 21).padding(.top, 18).padding(.bottom, 36)
  }
}

struct UpkeepOptions: View {
  @Environment(\.display) private var display
  @EnvironmentObject private var store: Store
  let bot: Bot

  private var choices: [(Int, String)] {
    var items = [(0, "無効"), (1, "毎日"), (7, "毎週")]
    if !items.contains(where: { $0.0 == bot.upkeepDays }) {
      items.append((bot.upkeepDays, "\(bot.upkeepDays) 日ごと"))
    }
    return items
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 15) {
      Text("記憶の定期整理").font(display.ui(16, .bold))
      Segments(
        label: "整理の頻度",
        selection: Binding(
          get: { bot.upkeepDays },
          set: { days in
            guard var updated = store.bots.first(where: { $0.id == bot.id }) else { return }
            updated.upkeepDays = days
            store.saveBot(updated)
          }), items: choices)
      Text(
        bot.upkeepDays > 0
          ? "午前3時以降、Manta の起動中に重複した記憶をまとめます。"
          : "定期整理は停止中です。予約した仕事は引き続き実行します。"
      )
      .font(display.ui(13)).lineSpacing(4).foregroundStyle(Color.mantaMuted)
      .fixedSize(horizontal: false, vertical: true)
      if !store.upkeepResult.isEmpty {
        Hairline()
        Text(store.upkeepResult).font(display.ui(13)).lineSpacing(4).textSelection(.enabled)
          .fixedSize(horizontal: false, vertical: true)
      }
      Button("今すぐ整理") { store.tidy() }.mantaButtonStyle(.manta(.secondary))
      Hairline()
      Toggle("会話から好みを推測する", isOn: Binding(
        get: { store.memoryReview.infer },
        set: { store.adjustMemory(.infer($0), generation: store.memoryReview.generation) }
      )).toggleStyle(MantaSwitch()).font(display.ui(13, .medium)).disabled(store.busy)
      Text("別々の依頼で繰り返した希望を、この Bot の提案に反映します。オフにすると推測を消去します。")
        .font(display.ui(13)).lineSpacing(4).foregroundStyle(Color.mantaMuted)
        .fixedSize(horizontal: false, vertical: true)
    }.padding(20).frame(width: 320).background(Color.mantaSurface)
  }
}

enum MemoryAction {
  case edit, copy, editAll, remove

  static func options(isItem: Bool, busy: Bool) -> [DropdownOption<Self>] {
    var rows: [DropdownOption<Self>] = []
    if isItem { rows.append(.init(.edit, "この記憶を編集…", symbol: "pencil")) }
    rows.append(.init(.copy, "コピー", symbol: "doc.on.doc"))
    rows.append(.init(.editAll, "長期記憶の全文を編集…", symbol: "book"))
    if isItem {
      rows.append(.init(
        .remove, "この記憶を削除…", symbol: "trash", tone: .destructive, enabled: !busy))
    }
    return rows
  }
}
