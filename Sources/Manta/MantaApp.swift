import SwiftUI

@main
struct MantaApp: App {
  @StateObject private var store = Store(
    home: FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".manta"))
  @NSApplicationDelegateAdaptor(Delegate.self) var delegate

  var body: some Scene {
    Window("Manta", id: "manta") {
      ContentView()
        .frame(minWidth: 860, minHeight: 600)
        .ignoresSafeArea(.container, edges: .top)
        .sheet(isPresented: $store.settingsOpen) { SettingsView().modifier(ErrorAlert()) }
        .sheet(isPresented: $store.newBotOpen) { NewBotView().modifier(ErrorAlert()) }
        .modifier(ErrorAlert())
        .environmentObject(store)
        .mantaStyle(store.appearance)
        .onAppear { delegate.start(store) }
    }
    .windowStyle(.hiddenTitleBar)
    .defaultSize(width: 1280, height: 820)
    .commands {
      CommandGroup(replacing: .appSettings) {
        Button("設定…") { store.openSettings() }.keyboardShortcut(",")
      }
      CommandGroup(after: .toolbar) {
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
  func body(content: Content) -> some View {
    content.alert(
      "Manta",
      isPresented: Binding(get: { store.error != nil }, set: { if !$0 { store.error = nil } })
    ) {
      Button("閉じる") { store.error = nil }
    } message: {
      Text(store.error ?? "")
    }
  }
}

@MainActor
final class Delegate: NSObject, NSApplicationDelegate {
  var store: Store?
  private var timer: Timer?
  func start(_ store: Store) {
    guard timer == nil else { return }
    self.store = store
    store.tick()
    timer = Timer.scheduledTimer(withTimeInterval: 15, repeats: true) { _ in
      Task { @MainActor in store.tick() }
    }
  }
  func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { false }
  func applicationWillTerminate(_ notification: Notification) {
    guard let store else { return }
    for key in Array(store.turns.keys) { store.cancel(key) }
    store.save()
  }
}
