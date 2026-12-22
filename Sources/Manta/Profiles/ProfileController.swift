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
    do {
      let index = try catalog ?? ProfileCatalog(root: root, validateAllHomes: false)
      var activeProblem: String?
      for profile in index.profiles where stores[profile.id] == nil {
        do {
          stores[profile.id] = try open(profile, in: index)
        } catch {
          if index.activeID == profile.id { activeProblem = error.localizedDescription }
        }
      }
      catalog = index
      error = activeProblem
    } catch {
      self.error = error.localizedDescription
    }
  }

  private func open(_ profile: ProfileRecord, in index: ProfileCatalog) throws -> Store {
    let home = try index.home(for: profile)
    let store = Store(home: home, profile: profile, opensMainChat: true, readUsage: readUsage,
                      executable: executable)
    guard store.readable else { throw MantaError(store.error ?? "設定を読み込めません。") }
    store.profiles = self
    return store
  }

  func select(_ id: String) throws {
    guard var updated = catalog, let profile = updated.profiles.first(where: { $0.id == id })
    else { throw MantaError("プロフィールの保存先を確認できません。") }
    let store = try stores[id] ?? open(profile, in: updated)
    try updated.select(id)
    if id != catalog?.activeID { store.navigate(.chat, push: false) }
    stores[id] = store
    catalog = updated
    error = nil
  }

  func create(name: String, symbol: String) throws {
    guard var updated = catalog else { throw MantaError("プロフィール一覧を読み込めません。") }
    _ = try updated.create(name: name, symbol: symbol)
    catalog = updated
    load()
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
