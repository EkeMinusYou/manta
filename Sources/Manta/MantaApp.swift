import SwiftUI

@main
enum MantaEntry {
  static let home = FileManager.default.homeDirectoryForCurrentUser
  static let root = home.appendingPathComponent(".manta")
  static let skills = home.appendingPathComponent(".agents/skills")

  @MainActor static func main() throws {
    if CommandLine.arguments.count == 3, CommandLine.arguments[1] == "--manta-runtime" {
      try RuntimeHost.run(root: root, source: URL(fileURLWithPath: CommandLine.arguments[2]), skills: skills)
    }
    MantaApp.main()
  }
}

struct MantaApp: App {
  @StateObject private var profiles = ProfileController(
    root: MantaEntry.root, runtime: RuntimeSocket(root: MantaEntry.root),
    skillDirectory: MantaEntry.skills,
    readUsage: { try QuotaReader.read($0, home: $1, executable: $2) })
  @NSApplicationDelegateAdaptor(Delegate.self) var delegate

  var body: some Scene {
    Window("Manta", id: "manta") {
      Group {
        if let store = profiles.active {
          MantaWindow(store: store).id(store.profileID)
        } else {
          ScrollView {
            ProfileRecovery(
              name: profiles.current?.name, issue: profiles.error ?? "",
              available: profiles.profiles.filter { profiles.stores[$0.id] != nil },
              reload: { profiles.load() },
              select: { id in
                do { try profiles.select(id) }
                catch { profiles.error = error.localizedDescription }
              })
              .frame(maxWidth: .infinity).padding(.vertical, 30)
          }
          .frame(minWidth: 660, minHeight: 420)
          .background(Color.mantaSurface)
        }
      }
      .onAppear { delegate.start(profiles) }
    }
    .windowStyle(.hiddenTitleBar)
    .defaultSize(width: 1280, height: 820)
    .commands {
      if let store = profiles.active {
        MantaCommands(store: store)
      }
    }
  }
}

private struct MantaWindow: View {
  @ObservedObject var store: Store

  var body: some View {
    ZStack {
      ContentView()
        .opacity(store.showsSettings ? 0 : 1)
        .disabled(store.showsSettings)
        .allowsHitTesting(!store.showsSettings)
        .accessibilityHidden(store.showsSettings)
      if store.showsSettings { SettingsView() }
    }
    .coordinateSpace(name: "windowContent")
    .interfaceZoom(store.appearance.zoomFactor)
    .frame(minWidth: max(860, 740 * store.appearance.zoomFactor),
           minHeight: max(600, 500 * store.appearance.zoomFactor))
    .ignoresSafeArea(.container, edges: .top)
    .mantaSheet(item: $store.sheet) { sheet in
      Group {
        switch sheet {
        case .newBot: NewBotView()
        case .search: TimelineSearch(saved: store.historyIndex)
        case .work: WorkRequest(request: store.workDrafts[store.selected] ?? (store.reply == nil ? store.draft : ""))
        case .schedule:
          if let entry = store.editingSchedule {
            AutomationEditor(value: entry, scheduler: store.scheduler)
          }
        case .delegate:
          BotRequest(request: store.delegationDrafts[store.mainBotID] ?? store.draft)
        }
      }
      .modifier(ErrorAlert(sheet: sheet))
      .mantaStyle(store.appearance)
      .presentationSizing(.fitted)
    }
    .onChange(of: store.showsSettings) {
      store.markConversationRead()
      if store.showsSettings { NSApp.keyWindow?.makeFirstResponder(nil) }
    }
    .modifier(ErrorAlert(sheet: nil))
    .environmentObject(store)
    .mantaStyle(store.appearance)
  }
}

private struct MantaCommands: Commands {
  @ObservedObject var store: Store

  var body: some Commands {
    CommandGroup(after: .newItem) {
      Button("新規タスク…") { store.sheet = .work }
        .keyboardShortcut("n", modifiers: [.command, .shift])
        .disabled(store.sheet != nil || store.showsSettings)
      Button("仕事を予約…") { store.editSchedule() }
        .keyboardShortcut("n", modifiers: [.command, .option])
        .disabled(store.sheet != nil || store.showsSettings)
    }
    CommandGroup(replacing: .appSettings) {
      Button("設定…") { store.openSettings() }.keyboardShortcut(",")
        .disabled(store.sheet != nil || store.showsSettings)
    }
    CommandGroup(after: .toolbar) {
      ForEach(Array(DeskPage.primary.enumerated()), id: \.offset) { index, destination in
        Button(destination.title) { store.navigate(destination, push: false) }
          .keyboardShortcut(KeyEquivalent(Character(String(index + 1))), modifiers: .command)
          .disabled(store.sheet != nil || store.showsSettings)
      }
      Button("戻る") { store.goBack() }.keyboardShortcut("[")
        .disabled(store.sheet != nil || store.showsSettings || store.backStack.isEmpty)
      Divider()
      ForEach(InterfaceZoom.allCases, id: \.self) { action in
        Button(action.title) { store.zoom(action) }
          .keyboardShortcut(action.key, modifiers: .control)
          .disabled(action.applying(to: store.appearance.zoomPercent) == store.appearance.zoomPercent)
      }
      Divider()
      Button("画面の文字を大きくする") { scale(by: 5) }
        .keyboardShortcut("=")
        .disabled(store.appearance.uiScale >= DisplayPreferences.uiScales.upperBound)
      Button("画面の文字を小さくする") { scale(by: -5) }
        .keyboardShortcut("-")
        .disabled(store.appearance.uiScale <= DisplayPreferences.uiScales.lowerBound)
      Button("画面の文字を標準に戻す") { scale(by: 100 - store.appearance.uiScale) }
        .keyboardShortcut("0")
    }
  }

  private func scale(by delta: Int) {
    var value = store.appearance
    let range = DisplayPreferences.uiScales
    value.uiScale = min(range.upperBound, max(range.lowerBound, value.uiScale + delta))
    store.setAppearance(value)
  }
}

private struct ErrorAlert: ViewModifier {
  @EnvironmentObject var store: Store
  let sheet: AppSheet?
  func body(content: Content) -> some View {
    content.mantaDialog(isPresented: Binding(
      get: { store.sheet == sheet && store.error != nil },
      set: { if !$0 && store.sheet == sheet { store.error = nil } }
    )) {
      MantaDialog(title: "操作を完了できませんでした", icon: "exclamationmark.triangle",
        message: store.error ?? "", cancel: "閉じる")
    }
  }
}

@MainActor
final class Delegate: NSObject, NSApplicationDelegate {
  private var profiles: ProfileController?
  private var timer: Timer?
  private var refresh: Timer?
  private var inputMonitor: Any?

  func start(_ profiles: ProfileController) {
    guard timer == nil else { return }
    self.profiles = profiles
    let inputEvents: NSEvent.EventTypeMask = [.keyDown, .leftMouseDown, .rightMouseDown, .otherMouseDown]
    inputMonitor = NSEvent.addLocalMonitorForEvents(matching: inputEvents) { [weak self] event in
      if event.type != .keyDown {
        ButtonFocus.shared.pointerDown()
        return event
      }
      ButtonFocus.shared.keyDown(event.keyCode, flags: event.modifierFlags)
      guard let store = self?.profiles?.active,
        let action = InterfaceZoom.shortcut(event.charactersIgnoringModifiers, flags: event.modifierFlags)
      else { return event }
      store.zoom(action)
      return nil
    }
    refresh = Timer.scheduledTimer(withTimeInterval: 0.5, repeats: true) { _ in
      Task { @MainActor in await profiles.pollRuntime() }
    }
    profiles.tick(refreshServices: true)
    timer = Timer.scheduledTimer(withTimeInterval: 15, repeats: true) { _ in
      Task { @MainActor in profiles.tick(refreshServices: NSApp.isActive) }
    }
  }

  func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { false }
  func applicationWillTerminate(_ notification: Notification) {
    if let inputMonitor { NSEvent.removeMonitor(inputMonitor) }
    timer?.invalidate()
    refresh?.invalidate()
  }
}
