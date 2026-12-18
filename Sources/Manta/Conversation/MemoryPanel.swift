import SwiftUI

struct MemoryPanel: View {
  @EnvironmentObject private var store: Store
  let bot: Bot
  @State private var editing: Note?
  private enum Note: String, Identifiable {
    case soul = "人格"
    case memory = "長期記憶"
    var id: Self { self }
    var file: String { self == .soul ? "SOUL.md" : "MEMORY.md" }
  }

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 18) {
        title(.soul)
        if store.soul.isEmpty {
          Text("Bot の役割や振る舞いを設定できます。").foregroundStyle(Color.mantaMuted)
        } else {
          MessageBody(text: store.soul)
        }
        Hairline()
        title(.memory)
        if store.memorySections.isEmpty {
          Text("会話を通して覚えた好みや決定がここに残ります。")
            .foregroundStyle(Color.mantaMuted).lineSpacing(4)
        }
        ForEach(store.memorySections) { section in
          VStack(alignment: .leading, spacing: 7) {
            MessageBody(text: section.text)
            if let source = section.source {
              Button {
                store.reveal(source.id)
              } label: {
                HStack(spacing: 5) {
                  Text(source.date, format: .dateTime.month().day())
                  Text("の会話を開く")
                  Image(systemName: "arrow.up.right")
                }.font(.system(size: 12, weight: .medium))
              }.buttonStyle(.borderless)
            }
          }
        }
        Hairline()
        VStack(alignment: .leading, spacing: 12) {
          HStack {
            Label("記憶の整理", systemImage: "sparkles").font(.headline)
            Spacer()
            Button("今すぐ整理") { store.tidy() }.buttonStyle(.borderless)
          }
          Picker(
            "重複の整理",
            selection: Binding(
              get: { bot.upkeepDays },
              set: { days in
                var updated = bot
                updated.upkeepDays = days
                store.saveBot(updated)
              })
          ) {
            Text("無効").tag(0)
            Text("毎日").tag(1)
            Text("毎週").tag(7)
            if ![0, 1, 7].contains(bot.upkeepDays) {
              Text("\(bot.upkeepDays) 日ごと").tag(bot.upkeepDays)
            }
          }.pickerStyle(.segmented).labelsHidden()
          if bot.upkeepDays > 0 {
            Text("午前3時以降、起動中に重複した記憶をまとめます。").font(.callout).foregroundStyle(Color.mantaMuted)
          }
          if !store.upkeepResult.isEmpty {
            Text(store.upkeepResult).font(.callout).foregroundStyle(Color.mantaMuted).textSelection(
              .enabled)
          }
        }
      }.font(.system(size: 14)).frame(maxWidth: .infinity, alignment: .leading).padding(19)
    }
    .sheet(item: $editing) { note in
      Editor(note: note, initial: note == .soul ? store.soul : store.memory)
    }
  }

  private func title(_ note: Note) -> some View {
    HStack(spacing: 8) {
      Text(note.rawValue).font(.system(size: 15, weight: .semibold))
      Text(note.file).font(.system(size: 11, design: .monospaced)).foregroundStyle(Color.mantaMuted)
      Spacer()
      Button {
        store.refreshNotes()
        editing = note
      } label: {
        Label("編集", systemImage: "pencil")
      }.buttonStyle(.borderless).accessibilityLabel(note.rawValue + "を編集")
    }
  }

  private struct Editor: View {
    @EnvironmentObject private var store: Store
    @Environment(\.dismiss) private var dismiss
    let note: Note
    @State private var baseline: String
    @State private var text: String
    private var latest: String { note == .soul ? store.soul : store.memory }

    init(note: Note, initial: String) {
      self.note = note
      _baseline = State(initialValue: initial)
      _text = State(initialValue: initial)
    }

    var body: some View {
      VStack(alignment: .leading, spacing: 15) {
        Text(note.rawValue + "を編集").font(.title2.bold())
        Text(note == .soul ? "役割や話し方を Markdown で記述します。" : "記憶は1項目ずつ箇条書きにします。削除しても元の会話は履歴に残ります。")
          .foregroundStyle(Color.mantaMuted)
        TextEditor(text: $text).font(.system(size: 14, design: .monospaced)).lineSpacing(5)
          .padding(9).background(Color.mantaSurface, in: RoundedRectangle(cornerRadius: 9))
          .overlay { RoundedRectangle(cornerRadius: 9).strokeBorder(Color.mantaLine) }
          .accessibilityLabel(note.file)
        if baseline != latest {
          Text("編集中に更新されました。").foregroundStyle(Color.mantaWarning)
          Button("編集を破棄して最新版を読み込む") {
            baseline = latest
            text = latest
          }
        } else if store.busy {
          Text("応答が終わると保存できます。").foregroundStyle(Color.mantaMuted)
        }
        HStack {
          Text(note.file).font(.callout.monospaced()).foregroundStyle(Color.mantaMuted)
          Spacer()
          Button("キャンセル", role: .cancel) { dismiss() }.keyboardShortcut(.cancelAction)
          Button("保存") {
            store.saveNote(text, isSoul: note == .soul, baseline: baseline)
            if store.error == nil { dismiss() } else { store.refreshNotes() }
          }.buttonStyle(ActionStyle(primary: true)).keyboardShortcut("s")
            .disabled(text == baseline || store.busy || baseline != latest)
        }
      }.padding(22).frame(width: 580, height: 470)
        .interactiveDismissDisabled(text != baseline)
    }
  }
}
