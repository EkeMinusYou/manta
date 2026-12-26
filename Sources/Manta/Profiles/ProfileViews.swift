import Combine
import SwiftUI

struct ProfileSwitcher: View {
  @EnvironmentObject private var store: Store
  @ObservedObject var controller: ProfileController
  let profileID: String
  @State private var adding = false

  var body: some View {
    if let profile = controller.profiles.first(where: { $0.id == profileID }) {
      DropdownButton(
        label: "プロフィールを切り替える", value: profile.name, symbol: profile.symbol
      ) { width in
        ProfileSwitcherPanel(controller: controller, profileID: profileID, width: max(308, width)) {
          select($0)
        } add: {
          adding = true
        } settings: {
          store.openSettings(.profiles)
        }
      }
      .mantaSheet(isPresented: $adding) {
        ProfileForm(profile: nil) { name, symbol in
          try controller.create(name: name, symbol: symbol)
        }
        .presentationSizing(.fitted)
      }
    }
  }

  private func select(_ id: String) {
    guard id != profileID else { return }
    do {
      try controller.select(id)
    } catch {
      store.error = error.localizedDescription
    }
  }
}

struct ProfileSwitcherPanel: View {
  @Environment(\.display) private var display
  @Environment(\.dismiss) private var dismiss
  @ObservedObject var controller: ProfileController
  let profileID: String
  var width: CGFloat = 308
  let select: (String) -> Void
  let add: () -> Void
  let settings: () -> Void
  @State private var liveCounts: [String: String]?

  private var otherChanges: AnyPublisher<Void, Never> {
    Publishers.MergeMany(
      controller.stores.filter { $0.key != profileID }.map { $0.value.objectWillChange }
    )
    .receive(on: DispatchQueue.main)
    .eraseToAnyPublisher()
  }

  private var otherCounts: [String: String] {
    controller.stores.reduce(into: [:]) { result, entry in
      let (id, store) = entry
      guard id != profileID else { return }
      let approvals = store.pending.count
      let work = store.library.jobs.lazy.filter(\.active).count
        + store.turns.values.lazy.filter { $0.jobID == nil }.count
      let counts = [
        approvals > 0 ? "承認待ち \(approvals)件" : nil,
        work > 0 ? "進行中 \(work)件" : nil,
        store.unread.isEmpty ? nil : "未読あり"
      ].compactMap { $0 }
      if !counts.isEmpty { result[id] = counts.joined(separator: " · ") }
    }
  }

  var body: some View {
    let counts = liveCounts ?? otherCounts
    let ordered = controller.profiles.sorted { $0.id == profileID && $1.id != profileID }
    let options = ordered.map {
      DropdownOption($0.id, $0.name, symbol: $0.symbol,
                     detail: controller.stores[$0.id] == nil ? "開けません · 選択して再試行" : counts[$0.id])
    }
    VStack(alignment: .leading, spacing: 0) {
      Text("プロフィール").font(display.ui(12, .bold)).foregroundStyle(Color.mantaMuted)
        .accessibilityAddTraits(.isHeader)
        .padding(.horizontal, 18).padding(.top, 14)
      DropdownList(options: options, selection: profileID, width: width, minimumRowHeight: 52, select: select)
      Hairline().padding(.horizontal, 16).padding(.bottom, 6)
      action("プロフィールを追加", symbol: "plus", perform: add)
      action("プロフィールの設定", symbol: "gearshape", perform: settings)
        .padding(.bottom, 8)
    }
    .frame(width: width)
    .background(Color.mantaSurface)
    .onReceive(otherChanges) {
      let counts = otherCounts
      if counts != liveCounts { liveCounts = counts }
    }
  }

  private func action(_ title: String, symbol: String, perform: @escaping () -> Void) -> some View {
    Button {
      dismiss()
      perform()
    } label: {
      HStack(spacing: 10) {
        Image(systemName: symbol).frame(width: 16).foregroundStyle(Color.mantaMuted)
          .accessibilityHidden(true)
        Text(title).font(display.ui(14, .semibold))
      }
      .padding(.horizontal, 12).frame(minHeight: 40)
    }
    .mantaButtonStyle(DeskRowStyle()).padding(.horizontal, 8)
  }
}

struct ProfileForm: View {
  @Environment(\.display) private var display
  @Environment(\.dismiss) private var dismiss
  @FocusState private var nameFocused: Bool
  let profile: ProfileRecord?
  let save: (String, String) throws -> Void
  @State var name: String
  @State var symbol: String
  @State private var issue: String?

  private static let icons = [
    ("person.crop.circle", "個人"), ("briefcase", "仕事"), ("house", "自宅"), ("book", "学習"),
    ("laptopcomputer", "コンピュータ"), ("heart", "ハート"), ("archivebox", "アーカイブ")
  ]

  init(
    profile: ProfileRecord?, name: String = "", symbol: String = "person.crop.circle",
    save: @escaping (String, String) throws -> Void
  ) {
    self.profile = profile
    self.save = save
    _name = State(initialValue: profile?.name ?? name)
    _symbol = State(initialValue: profile?.symbol ?? symbol)
  }

  private var cleanName: String { name.trimmingCharacters(in: .whitespacesAndNewlines) }
  private var changed: Bool { cleanName != (profile?.name ?? "") || symbol != (profile?.symbol ?? Self.icons[0].0) }

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      Text(profile == nil ? "プロフィールを追加" : "プロフィールを編集")
        .font(display.ui(21, .bold)).accessibilityAddTraits(.isHeader)
      if profile == nil {
        Text("チャット・Bot・アカウント・サービス連携を分けて使えます。")
          .font(display.ui(13)).foregroundStyle(Color.mantaMuted)
          .fixedSize(horizontal: false, vertical: true).padding(.top, 10)
      }
      Text("名前").font(display.ui(14, .bold)).padding(.top, 25).padding(.bottom, 9)
      TextField("例　仕事", text: $name).textFieldStyle(.plain)
        .font(display.ui(15, .semibold)).focused($nameFocused)
        .fieldBorder(focused: nameFocused).accessibilityLabel("プロフィール名")
        .onChange(of: name) { issue = nil }
      Text("アイコン").font(display.ui(14, .bold)).padding(.top, 20).padding(.bottom, 9)
      HStack(spacing: 11) {
        ForEach(Self.icons, id: \.0) { icon, label in
          let selected = symbol == icon
          Button {
            symbol = icon
            issue = nil
          } label: {
            Image(systemName: icon).font(display.ui(16, .medium))
              .foregroundStyle(selected ? display.accent.ink : Color.mantaMuted)
              .frame(width: 40, height: 36)
              .background(selected ? display.accent.tint : Color.mantaSettings, in: RoundedRectangle(cornerRadius: 9))
          }
          .mantaButtonStyle(.plain)
          .accessibilityLabel(label).accessibilityAddTraits(selected ? .isSelected : [])
          .help(label)
        }
      }
      if let issue {
        Text(issue).font(display.ui(13)).foregroundStyle(Color.mantaWarning)
          .fixedSize(horizontal: false, vertical: true).padding(.top, 10)
      }
      HStack(spacing: 9) {
        Spacer()
        Button("キャンセル", role: .cancel) { dismiss() }
          .mantaButtonStyle(.manta(.plain)).keyboardShortcut(.cancelAction)
        Button(profile == nil ? "追加して開く" : "保存", action: submit)
          .mantaButtonStyle(.manta(.primary, width: profile == nil ? 124 : 86))
          .keyboardShortcut(.defaultAction).disabled(cleanName.isEmpty || !changed)
      }.padding(.top, 27)
    }
    .padding(26).frame(width: 472)
    .frame(minHeight: profile == nil ? 336 : nil, alignment: .topLeading)
    .background(Color.mantaSurface)
    .interactiveDismissDisabled(changed)
    .onAppear { nameFocused = name.isEmpty }
  }

  private func submit() {
    do {
      try save(cleanName, symbol)
      dismiss()
    } catch {
      issue = error.localizedDescription
    }
  }
}

struct ProfileSettingsPane: View {
  @Environment(\.display) private var display
  @EnvironmentObject private var store: Store
  @ObservedObject var controller: ProfileController
  let profileID: String
  @State private var knowledge: ProfileKnowledge?
  @State private var issue: String?
  @State private var deleting = false
  @State private var deletionError: String?
  @State private var editingProfile = false
  @State private var editingNote: EditingNote?

  private struct EditingNote: Identifiable {
    let note: SharedNote
    let baseline: String
    var id: SharedNote { note }
  }

  var body: some View {
    if let profile = controller.profiles.first(where: { $0.id == profileID }) {
      VStack(alignment: .leading, spacing: 0) {
        HStack(spacing: 14) {
          SettingsIcon(systemName: profile.symbol)
          VStack(alignment: .leading, spacing: 4) {
            Text(profile.name).font(display.ui(18, .bold)).lineLimit(1).truncationMode(.middle)
              .help(profile.name)
            caption("このプロフィールの Bot・サービス連携・アカウント")
          }
          Spacer(minLength: 8)
          Button("編集") { editingProfile = true }
            .mantaButtonStyle(.manta(.link)).accessibilityLabel("プロフィールを編集").fixedSize()
        }
        Hairline().padding(.vertical, 23)
        HStack(alignment: .top, spacing: 12) {
          VStack(alignment: .leading, spacing: 8) {
            Text("メイン担当").font(display.ui(17, .bold)).accessibilityAddTraits(.isHeader)
            caption("メインチャットで話す Bot です。")
          }
          Spacer(minLength: 0)
          ChoiceMenu(
            label: "メイン担当", selection: Binding(get: { store.mainBotID }, set: { _ = store.setMainBot($0) }),
            options: store.bots.map { .init($0.id, $0.name, symbol: "cpu") },
            value: store.mainBot?.name ?? "選んでください", symbol: "cpu"
          )
          .frame(idealWidth: 242, maxWidth: 242)
        }
        caption("進行中の仕事と予約は、それぞれに設定された担当が続けます。").padding(.top, 12)
        Hairline().padding(.vertical, 23)
        Text("すべての Bot に共有").font(display.ui(17, .bold)).accessibilityAddTraits(.isHeader)
        caption("このプロフィールで使う方針や知識を自分で編集できます。").padding(.top, 8)
        if let knowledge {
          ForEach(SharedNote.allCases) { note in
            noteRow(note, text: knowledge[note])
            if note != SharedNote.allCases.last { Hairline().padding(.leading, 32) }
          }
        }
        if let issue {
          HStack(alignment: .top) {
            Text(issue).font(display.ui(13)).foregroundStyle(Color.mantaWarning)
              .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 8)
            Button("再読み込み", action: loadKnowledge).mantaButtonStyle(.manta(.link)).fixedSize()
          }.padding(.top, 12)
        }
        Hairline().padding(.vertical, 23)
        HStack(spacing: 14) {
          VStack(alignment: .leading, spacing: 8) {
            Text("プロフィールの削除").font(display.ui(17, .bold))
            caption(controller.replacement == nil && controller.profiles.count > 1
              ? "削除するには、切り替え先のプロフィールが必要です。"
              : "プロジェクトと作業ツリーは元の場所に残ります。")
          }
          Spacer(minLength: 0)
          Button("削除…", role: .destructive) { deleting = true }
            .mantaButtonStyle(.plain).font(display.ui(14, .semibold)).foregroundStyle(.red)
            .fixedSize().disabled(controller.replacement == nil && controller.profiles.count > 1)
            .accessibilityLabel("プロフィールを削除")
        }
        .alert("「\(profile.name)」を削除しますか？", isPresented: $deleting) {
          Button("キャンセル", role: .cancel) {}
          Button("削除", role: .destructive) {
            do { try controller.deleteCurrent(id: profile.id, switchingTo: controller.replacement?.id) }
            catch { deletionError = error.localizedDescription }
          }
        } message: {
          let after = controller.replacement.map { "「\($0.name)」に切り替わります。" }
            ?? "最後のプロフィールなので、空の「プライベート」を作成します。"
          Text("Bot、会話、記憶、予約、専用アカウント設定をゴミ箱に移し、サービス連携を解除します。Mac の元の CLI ログインは残ります。" + after)
        }
        if let deletionError {
          Text(deletionError).font(display.ui(13)).foregroundStyle(Color.mantaWarning)
            .fixedSize(horizontal: false, vertical: true).padding(.top, 12)
        }
      }
      .onAppear(perform: loadKnowledge)
      .mantaSheet(isPresented: $editingProfile) {
        ProfileForm(profile: profile) { name, symbol in
          try controller.update(id: profile.id, name: name, symbol: symbol)
        }
        .presentationSizing(.fitted)
      }
      .mantaSheet(item: $editingNote) { editing in
        SharedNoteEditor(note: editing.note, initial: editing.baseline, saved: loadKnowledge)
          .presentationSizing(.fitted)
      }
    }
  }

  private func caption(_ text: String) -> some View {
    Text(text).font(display.ui(13)).foregroundStyle(Color.mantaMuted)
      .fixedSize(horizontal: false, vertical: true)
  }

  private func noteRow(_ note: SharedNote, text: String) -> some View {
    let summary = text.split(whereSeparator: \.isNewline)
      .first { !$0.trimmingCharacters(in: .whitespaces).isEmpty }
    return HStack(alignment: .center, spacing: 14) {
      Image(systemName: note == .soul ? "safari" : "book")
        .font(display.ui(16, .medium)).foregroundStyle(display.accent.ink)
        .frame(width: 18).accessibilityHidden(true)
      VStack(alignment: .leading, spacing: 6) {
        HStack(spacing: 12) {
          Text(note.title).font(display.ui(15, .bold)).lineLimit(1)
          Text(note.rawValue).font(display.ui(12, .medium)).foregroundStyle(Color.mantaMuted)
            .lineLimit(1)
        }
        Text(summary.map(String.init) ?? "未記入")
          .font(display.ui(13)).foregroundStyle(Color.mantaMuted).lineLimit(1)
      }
      Spacer(minLength: 0)
      Button("編集") { editingNote = EditingNote(note: note, baseline: text) }
        .mantaButtonStyle(.manta(.link)).accessibilityLabel(note.title + "を編集").fixedSize()
    }.padding(.vertical, 13)
  }

  private func loadKnowledge() {
    do {
      knowledge = try ProfileKnowledge.read(store.home)
      issue = nil
    } catch {
      knowledge = nil
      issue = "共有ノートを読み込めません。\n" + error.localizedDescription
    }
  }
}

private extension SharedNote {
  var title: String { self == .soul ? "共通の方針" : "共通の記憶" }
}

private struct SharedNoteEditor: View {
  @Environment(\.display) private var display
  @Environment(\.dismiss) private var dismiss
  @EnvironmentObject private var store: Store
  @FocusState private var focused: Bool
  let note: SharedNote
  let saved: () -> Void
  @State private var baseline: String
  @State private var text: String
  @State private var issue: String?
  @State private var confirming: Discard?

  private enum Discard: String, Identifiable {
    case close = "閉じる"
    case reload = "再読み込み"
    var id: Self { self }
  }

  init(note: SharedNote, initial: String, saved: @escaping () -> Void) {
    self.note = note
    self.saved = saved
    _baseline = State(initialValue: initial)
    _text = State(initialValue: initial)
  }

  private var changed: Bool { !baseline.utf8.elementsEqual(text.utf8) }
  private var running: Bool { !store.turns.isEmpty }

  var body: some View {
    VStack(alignment: .leading, spacing: 14) {
      HStack {
        Text(note.title + "を編集").font(display.ui(19, .bold))
        Spacer()
        Text(note.rawValue).font(display.ui(13, .medium)).foregroundStyle(Color.mantaMuted)
      }
      Text("このプロフィールのすべての Bot に共有されます。")
        .font(display.ui(13)).foregroundStyle(Color.mantaMuted)
      TextEditor(text: $text)
        .font(display.monospace).lineSpacing(5).scrollContentBackground(.hidden)
        .focused($focused).padding(.vertical, 10).fieldBorder(focused: focused)
        .frame(minHeight: 160).accessibilityLabel(note.title)
      if let issue {
        Text(issue).font(display.ui(13)).foregroundStyle(Color.mantaWarning)
          .lineLimit(4)
      } else if running {
        Text("このプロフィールの作業が終わると保存できます。")
          .font(display.ui(13)).foregroundStyle(Color.mantaMuted)
      }
      Hairline()
      HStack(spacing: 8) {
        Button("再読み込み") { discard(.reload) }.mantaButtonStyle(.manta(.link))
        if issue != nil, changed { CopyButton(value: text) }
        Spacer(minLength: 0)
        Button("キャンセル", role: .cancel) { discard(.close) }
          .mantaButtonStyle(.manta(.plain)).keyboardShortcut(.cancelAction)
        Button("保存", action: save)
          .mantaButtonStyle(.manta(.primary, width: 86)).keyboardShortcut("s")
          .disabled(!changed || running)
      }
    }
    .padding(26).frame(width: 580, height: 470).background(Color.mantaSurface)
    .interactiveDismissDisabled(changed)
    .onAppear { focused = true }
    .alert(
      "未保存の変更を破棄しますか？",
      isPresented: Binding(get: { confirming != nil }, set: { if !$0 { confirming = nil } }),
      presenting: confirming
    ) { action in
      Button("破棄して" + action.rawValue, role: .destructive) { perform(action) }
      Button("編集を続ける", role: .cancel) {}
    }
  }

  private func discard(_ action: Discard) {
    if changed { confirming = action } else { perform(action) }
  }

  private func perform(_ action: Discard) {
    switch action {
    case .close: dismiss()
    case .reload:
      do {
        let latest = try ProfileKnowledge.read(store.home)[note]
        baseline = latest
        text = latest
        issue = nil
        saved()
      } catch {
        issue = "共有ノートを再読み込みできません。\n" + error.localizedDescription
      }
    }
  }

  private func save() {
    do {
      try store.saveSharedNote(text, note: note, expecting: baseline)
      saved()
      dismiss()
    } catch {
      issue = error.localizedDescription
    }
  }
}
