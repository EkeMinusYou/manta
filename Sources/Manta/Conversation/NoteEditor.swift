import SwiftUI

struct NoteEditor: View {
  enum Target: Identifiable {
    case soul, memory, append
    case item(MemorySection)

    var id: String { title }
    var title: String {
      switch self {
      case .soul: "人格を編集"
      case .memory: "長期記憶を編集"
      case .append: "記憶を追加"
      case .item: "記憶を編集"
      }
    }
    var hint: String {
      switch self {
      case .soul: "Bot の役割や話し方を Markdown で記述します。"
      case .memory: "削除や訂正をしても元の会話は履歴に残ります。"
      case .append: "この Bot に覚えておいてほしいことを1行で入力してください。"
      case .item(let section): section.supplemental
        ? "適用期間を変えずに内容を訂正します。元の会話は履歴に残ります。"
        : "この項目だけを更新します。元の会話は履歴に残ります。"
      }
    }
    var isSoul: Bool {
      if case .soul = self { return true }
      return false
    }
    var file: String {
      if case .item(let section) = self, section.supplemental { return "期間のある記憶" }
      return isSoul ? "SOUL.md" : "MEMORY.md"
    }
    var fullDocument: Bool {
      switch self {
      case .soul, .memory: true
      case .append, .item: false
      }
    }
    func initialText(_ baseline: String) -> String {
      switch self {
      case .soul, .memory: baseline
      case .append: ""
      case .item(let section): section.itemText ?? ""
      }
    }
    func document(for text: String, baseline: String) throws -> String {
      switch self {
      case .soul, .memory: text
      case .append: try MemoryChange.append(text).applied(to: baseline)
      case .item(let section): try MemoryChange.replace(section, text).applied(to: baseline)
      }
    }
  }

  @EnvironmentObject private var store: Store
  @Environment(\.display) private var display
  @Environment(\.dismiss) private var dismiss
  @FocusState private var focused: Bool
  let target: Target
  @State private var baseline: String
  @State private var text: String
  @State private var issue: String?

  init(target: Target, initial: String) {
    self.target = target
    _baseline = State(initialValue: initial)
    _text = State(initialValue: target.initialText(initial))
  }

  private var latest: String { target.isSoul ? store.soul : store.memory }
  private var changed: Bool { text != target.initialText(baseline) }
  private var validation: String? {
    if baseline != latest { return "編集中に更新されました。最新版を確認してください。" }
    if store.busy { return "応答が終わると保存できます。" }
    if !target.fullDocument
      && text.trimmingCharacters(in: .whitespacesAndNewlines).contains(where: \.isNewline)
    {
      return "1件につき1行で入力してください。複数行の編集には「全文を編集」を使えます。"
    }
    return nil
  }
  private var valid: Bool {
    if target.fullDocument { return changed }
    let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
    return !trimmed.isEmpty && trimmed != target.initialText(baseline)
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 17) {
      HStack {
        Text(target.title).font(display.ui(19, .bold))
        Spacer()
        Text(target.file).font(display.ui(13, .medium)).foregroundStyle(Color.mantaMuted)
      }
      Text(target.hint).font(display.ui(13)).foregroundStyle(Color.mantaMuted).lineSpacing(4)
        .fixedSize(horizontal: false, vertical: true)
      TextEditor(text: $text)
        .font(target.fullDocument ? display.monospace : display.ui(14))
        .lineSpacing(5).scrollContentBackground(.hidden)
        .focused($focused).padding(.vertical, 10).fieldBorder(focused: focused)
        .frame(minHeight: 90)
        .accessibilityLabel(target.file)
        .onChange(of: text) { issue = nil }
      if let validation = validation ?? issue {
        HStack(alignment: .top) {
          Text(validation).font(display.ui(13)).foregroundStyle(Color.mantaWarning)
            .fixedSize(horizontal: false, vertical: true)
          if baseline != latest {
            Spacer()
            if case .item = target {
              CopyButton(value: text)
            } else {
              Button(target.fullDocument ? "編集を破棄して再読込" : "新しい記憶を読み込む") {
                baseline = latest
                if target.fullDocument { text = latest }
                issue = nil
              }.mantaButtonStyle(.manta(.link))
            }
          }
        }
      }
      Hairline()
      HStack(spacing: 12) {
        Spacer()
        Button("キャンセル", role: .cancel) { dismiss() }.mantaButtonStyle(.manta(.plain))
          .keyboardShortcut(.cancelAction)
        Button("保存", action: save)
          .mantaButtonStyle(.manta(.primary, width: 86)).keyboardShortcut("s")
          .disabled(!valid || validation != nil)
      }
    }.padding(26)
      .frame(
        width: target.fullDocument ? 580 : 520,
        height: target.fullDocument ? 470 : (validation == nil && issue == nil ? 286 : 352)
      )
      .background(Color.mantaSurface)
      .interactiveDismissDisabled(changed)
      .onAppear { focused = true }
  }

  private func save() {
    do {
      if case .item(let section) = target, section.supplemental, let version = section.version {
        guard store.memorySections.contains(where: { $0.version == version }) else { throw HistoryError.memoryChanged }
        store.adjustMemory(.revise(version.id, text), generation: store.memoryReview.generation)
      } else {
        let document = try target.document(for: text, baseline: baseline)
        store.saveNote(document, isSoul: target.isSoul, baseline: baseline)
      }
      if let error = store.error {
        issue = error
        store.error = nil
        store.refreshNotes()
      } else {
        dismiss()
      }
    } catch {
      issue = error.localizedDescription
    }
  }
}
