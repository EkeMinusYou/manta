import SwiftUI

struct DelegationPanel: View {
  @EnvironmentObject private var store: Store
  @Environment(\.display) private var display
  @Environment(\.conversationLayout) private var layout
  let approval: Approval
  let delegation: Delegation
  @FocusState private var editing: Bool

  private var text: Binding<String> {
    Binding(get: { store.delegationText[approval.id] ?? approval.detail },
            set: { store.delegationText[approval.id] = $0 })
  }

  private var context: String {
    let sender = store.library.conversation(approval.botID)?.name ?? "依頼元"
    let choice = delegation.choice
    let account = store.accounts.first { $0.id == choice.accountID }
    return ["\(sender) から", account?.label ?? choice.accountID, choice.modelDescription,
            choice.mode.isEmpty ? "標準権限" : choice.mode]
      .filter { !$0.isEmpty }.joined(separator: "  /  ")
  }

  var body: some View {
    let compact = layout.compactHeight
    VStack(alignment: .leading, spacing: compact ? 8 : 14) {
      HStack(spacing: 10) {
        Image(systemName: "person.crop.square").foregroundStyle(display.accent.ink)
        Text("\(delegation.name) に依頼しますか？")
          .font(display.ui(16, .bold)).lineLimit(1).truncationMode(.middle)
          .help(delegation.name)
        Spacer(minLength: 0)
        if store.approvals.count > 1 {
          Button("承認待ち \(store.approvals.count) 件") { store.navigate(.approvals) }
            .mantaButtonStyle(.manta(.link))
        }
      }
      Text(verbatim: context).font(display.ui(13, .medium)).lineLimit(2)
        .foregroundStyle(Color.mantaMuted).textSelection(.enabled)
      TextField("担当 Bot に送る依頼文", text: text, axis: .vertical)
        .font(display.ui(14)).textFieldStyle(.plain).focused($editing)
        .lineLimit(2...(compact ? 3 : 5)).padding(12)
        .frame(maxWidth: .infinity, minHeight: compact ? 56 : 70, alignment: .topLeading)
        .background(Color.mantaInspector, in: RoundedRectangle(cornerRadius: 10))
        .overlay {
          RoundedRectangle(cornerRadius: 10)
            .strokeBorder(editing ? display.accent.ink : Color.mantaLine).allowsHitTesting(false)
        }
      HStack(spacing: 14) {
        Button("依頼文を編集") { editing = true }.mantaButtonStyle(.manta(.link))
        Spacer(minLength: 0)
        Button("見送る") { store.answer(approval, 1) }.mantaButtonStyle(.manta(.plain))
        Button("Bot に依頼") {
          store.confirmDelegation(approval.id, task: text.wrappedValue)
        }.mantaButtonStyle(.manta(.primary, width: 125))
          .disabled(text.wrappedValue.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
      }
    }
    .padding(.horizontal, 20).padding(.vertical, compact ? 12 : 20)
    .background(Color.mantaSurface, in: RoundedRectangle(cornerRadius: 14))
    .overlay { RoundedRectangle(cornerRadius: 14).strokeBorder(display.accent.ink.opacity(0.30)) }
  }
}
