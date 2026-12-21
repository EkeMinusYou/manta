import SwiftUI

@MainActor
final class ProfileController: ObservableObject {
  @Published private(set) var catalog: ProfileCatalog?
  @Published var error: String?
  private(set) var stores: [String: Store] = [:]
  private let root: URL
  private let managedPath: String
  private let readUsage: UsageReader?
  private let executable: (Provider) -> URL?

  init(root: URL, readUsage: UsageReader? = nil, executable: @escaping (Provider) -> URL? = Workspace.executable) {
    self.root = root
    managedPath = root.resolvingSymlinksInPath().standardizedFileURL.path.lowercased()
    self.readUsage = readUsage
    self.executable = executable
    load()
  }

  var active: Store? { catalog.flatMap { stores[$0.activeID] } }
  var profiles: [ProfileRecord] { catalog?.profiles ?? [] }
  var current: ProfileRecord? { profiles.first { $0.id == catalog?.activeID } }

  func manages(_ project: Project) -> Bool {
    let path = project.path.lowercased()
    return path == managedPath || path.hasPrefix(managedPath + "/")
  }

  func load() {
    guard stores.isEmpty else { return }
    do {
      let loaded = try ProfileCatalog(root: root)
      let locations = try loaded.profiles.map { ($0, try loaded.home(for: $0)) }
      for (profile, home) in locations {
        open(profile, at: home)
      }
      catalog = loaded
      error = nil
    } catch {
      self.error = error.localizedDescription
    }
  }

  private func open(_ profile: ProfileRecord, at home: URL) {
    let store = Store(home: home, profile: profile, opensToday: true, readUsage: readUsage,
                      executable: executable)
    store.profiles = self
    stores[profile.id] = store
  }

  func select(_ id: String) throws {
    guard var updated = catalog, let destination = stores[id],
      let record = updated.profiles.first(where: { $0.id == id }),
      try updated.home(for: record) == destination.home
    else { throw MantaError("プロフィールの保存先を確認できません。") }
    try updated.select(id)
    catalog = updated
  }

  func create(name: String, symbol: String) throws {
    guard var updated = catalog else { throw MantaError("プロフィール一覧を読み込めません。") }
    let record = try updated.create(name: name, symbol: symbol)
    open(record, at: try updated.home(for: record))
    catalog = updated
  }

  func update(id: String, name: String, symbol: String) throws {
    guard var updated = catalog else { throw MantaError("プロフィール一覧を読み込めません。") }
    try updated.update(id: id, name: name, symbol: symbol)
    catalog = updated
  }

  func tick(refreshServices: Bool) {
    for store in stores.values {
      store.tick()
      if refreshServices { store.services.refresh(force: false) }
    }
  }

  func stop() {
    for store in stores.values {
      for key in Array(store.turns.keys) { store.cancel(key) }
      store.save()
    }
  }
}
