import SwiftUI

@MainActor
final class ProfileController: ObservableObject {
  @Published private(set) var catalog: ProfileCatalog?
  @Published var error: String?
  private(set) var stores: [String: Store] = [:]
  let skillDirectory: URL?
  let root: URL
  let runtime: RuntimeSocket?
  var polling = false
  var failedPolls = 0
  private let managedPath: String
  private let readUsage: UsageReader?
  private let executable: (Provider) -> URL?

  init(root: URL, runtime: RuntimeSocket? = nil, skillDirectory: URL? = nil, readUsage: UsageReader? = nil, executable: @escaping (Provider) -> URL? = Workspace.executable) {
    self.root = root
    self.runtime = runtime
    self.skillDirectory = skillDirectory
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

  func reloadMirrors(_ reply: RuntimeReply) throws {
    let index = try ProfileCatalog(root: root, validateAllHomes: false)
    let previous = catalog?.activeID
    for (id, store) in stores where !index.profiles.contains(where: { $0.id == id }) {
      store.retireProfile()
      _ = store.services.retireProfile()
      stores[id] = nil
    }
    for profile in index.profiles where stores[profile.id] == nil && reply.states[profile.id] != nil {
      stores[profile.id] = try open(profile, in: index)
    }
    catalog = index
    error = reply.problem
    if previous != index.activeID, let active, !active.bots.isEmpty { active.navigate(.chat, push: false) }
  }

  func load() {
    do {
      if let runtime {
        let reply = try runtime.connect()
        try reloadMirrors(reply)
        apply(reply)
        return
      }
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
    let store = Store(home: home, runtime: runtime, profile: profile, opensMainChat: true, readUsage: readUsage,
                      executable: executable)
    guard store.readable else { throw MantaError(store.error ?? "設定を読み込めません。") }
    store.profiles = self
    return store
  }

  func select(_ id: String) throws {
    if runtime != nil { try remote(.select(id)); return }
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
    if runtime != nil { try remote(.create(name, symbol)); return }
    guard var updated = catalog else { throw MantaError("プロフィール一覧を読み込めません。") }
    _ = try updated.create(name: name, symbol: symbol)
    catalog = updated
    load()
  }

  func update(id: String, name: String, symbol: String) throws {
    if runtime != nil { try remote(.update(id, name, symbol)); return }
    guard var updated = catalog else { throw MantaError("プロフィール一覧を読み込めません。") }
    try updated.update(id: id, name: name, symbol: symbol)
    catalog = updated
  }

  var replacement: ProfileRecord? {
    profiles.first { $0.id != catalog?.activeID && stores[$0.id] != nil }
  }

  func deleteCurrent(id: String, switchingTo next: String?,
                     trash: (URL) throws -> Void = { try FileManager.default.trashItem(at: $0, resultingItemURL: nil) }) throws {
    if runtime != nil { try remote(.delete(id, next)); return }
    guard var updated = catalog, updated.activeID == id, let store = active,
          next == replacement?.id else {
      throw MantaError("切り替え先のプロフィールを確認してください。")
    }
    guard store.turns.isEmpty, store.pending.isEmpty, store.outbox.values.allSatisfy({ $0.isEmpty }),
          store.worktreeCleanupActivity == nil else {
      throw MantaError("実行中の仕事や承認待ち、作業ツリーの整理が終わってから削除してください。")
    }
    let warning = try updated.deleteActive(id: id, switchingTo: next, trash: trash)
    store.retireProfile()
    let cleared = store.services.retireProfile()
    stores[id] = nil
    catalog = updated
    if next == nil { load() }
    active?.navigate(.chat, push: false)
    let warnings = [warning, cleared ? nil : "キーチェーンに連携先の認証情報が残っている可能性があります。"].compactMap { $0 }
    if !warnings.isEmpty { active?.error = warnings.joined(separator: "\n") }
  }

  func tick(refreshServices: Bool) {
    for store in stores.values {
      store.tick()
      if refreshServices { store.services.refresh(force: false) }
    }
  }

  func stop() {
    guard runtime == nil else { return }
    for store in stores.values {
      for key in Array(store.turns.keys) { store.cancel(key) }
      store.save()
    }
  }
}
