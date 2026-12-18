import SwiftUI

@MainActor
struct MemoryPanel: View {
  @EnvironmentObject private var store: Store
  @State private var baseline = ""
  @State private var editing = false
  @State private var soul = ""
  @State private var memory = ""
  @State private var originalSoul = ""
  @State private var originalMemory = ""
  let bot: Bot

  private var notesChangedDuringEdit: Bool {
    (soul != originalSoul && store.soul != originalSoul)
      || (memory != originalMemory && store.memory != originalMemory)
  }

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 17) {
        HStack {
          Text("人格と記憶").font(.headline)
          Spacer()
          Button {
            loadNotes()
            editing = true
          } label: {
            Label("編集", systemImage: "pencil")
          }
          .buttonStyle(.borderless)
        }
        note(title: "SOUL.md", text: store.soul, empty: "Bot の役割や振る舞いを設定できます。")
        Divider()
        note(title: "MEMORY.md", text: store.memory, empty: "会話から覚えたことがここに表示されます。")
        Divider()
        HStack(alignment: .top) {
          Label("記憶の定期整理", systemImage: "sparkles")
            .font(.callout.weight(.semibold))
          Spacer()
          Button("今すぐ整理") { store.tidy() }
            .buttonStyle(.borderless)
        }
        Picker(
          "頻度",
          selection: Binding(
            get: { bot.upkeepDays },
            set: { interval in
              var updated = bot
              updated.upkeepDays = interval
              store.saveBot(updated)
            }
          )
        ) {
          Text("無効").tag(0)
          Text("毎日").tag(1)
          Text("毎週").tag(7)
          if ![0, 1, 7].contains(bot.upkeepDays) {
            Text("\(bot.upkeepDays) 日ごと").tag(bot.upkeepDays)
          }
        }
        if !store.upkeepResult.isEmpty {
          Text(store.upkeepResult)
            .font(.caption)
            .foregroundStyle(.secondary)
            .textSelection(.enabled)
        }
      }
      .padding(17)
    }
    .sheet(isPresented: $editing) {
      VStack(alignment: .leading, spacing: 12) {
        Text("人格と記憶を編集").font(.headline)
        editor("SOUL.md", text: $soul)
        editor("MEMORY.md", text: $memory)
        if notesChangedDuringEdit {
          Text("編集中に記録が更新されました。最新の内容を読み込むと編集内容は破棄されます。")
            .font(.caption)
            .foregroundStyle(.secondary)
          Button("最新の内容を読み込む") { loadNotes() }
        }
        HStack {
          Spacer()
          Button("キャンセル", role: .cancel) { editing = false }
            .keyboardShortcut(.cancelAction)
          Button("保存") {
            store.saveNotes(
              soul: soul == originalSoul ? store.soul : soul,
              memory: memory == originalMemory ? store.memory : memory
            )
            if store.error == nil { editing = false }
          }
          .buttonStyle(.borderedProminent)
          .disabled(notesChangedDuringEdit)
          .keyboardShortcut(.defaultAction)
        }
      }
      .padding(18)
      .frame(width: 480, height: 432)
    }
  }

  private func loadNotes() {
    originalSoul = store.soul
    originalMemory = store.memory
    soul = originalSoul
    memory = originalMemory
  }

  private func note(title: String, text: String, empty: String) -> some View {
    VStack(alignment: .leading, spacing: 7) {
      Text(title).font(.caption.weight(.semibold)).foregroundStyle(.secondary)
      Text(text.isEmpty ? empty : text)
        .font(.callout)
        .foregroundStyle(text.isEmpty ? .secondary : .primary)
        .lineSpacing(3)
        .textSelection(.enabled)
    }
  }

  private func editor(_ title: String, text: Binding<String>) -> some View {
    VStack(alignment: .leading, spacing: 5) {
      Text(title).font(.caption.weight(.semibold))
      TextEditor(text: text)
        .font(.system(.body, design: .monospaced))
        .padding(5)
        .border(Color(nsColor: .separatorColor))
        .accessibilityLabel(title)
    }
  }
}
