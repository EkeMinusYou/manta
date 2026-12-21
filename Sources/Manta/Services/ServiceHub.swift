import Combine
import Foundation

@MainActor
final class ServiceHub: ObservableObject {
  @Published private(set) var preferences = ServicePreferences()
  @Published private(set) var snapshots = [UUID: ServiceSnapshot]()
  @Published private(set) var loading = Set<UUID>()
  @Published var error: String?
  private let file: URL
  private let transport: ServiceTransport
  private var readable = true
  private var tokens = [UUID: String]()
  private var tasks = [UUID: Task<Void, Never>]()
  private var nextCheck = [UUID: Date]()
  private var revisions = [UUID: UUID]()

  init(home: URL, transport: @escaping ServiceTransport = ServiceClient.live) {
    file = home.appendingPathComponent("services.json")
    self.transport = transport
    do {
      let data = try Data(contentsOf: file)
      var saved = try JSONDecoder().decode(ServicePreferences.self, from: data)
      saved.connections = try saved.connections.map { try $0.validated() }
      guard Set(saved.connections.map(\.id)).count == saved.connections.count else {
        throw MantaError("接続が重複しています。")
      }
      preferences = saved
    } catch let failure as CocoaError where failure.code == .fileReadNoSuchFile {
      return
    } catch {
      readable = false
      self.error = "サービス設定を読み込めません。上書きを停止しました。"
    }
  }

  var connections: [ServiceConnection] { preferences.connections }
  var items: [InboxItem] { snapshots.values.flatMap(\.items) }
  var reviews: [InboxItem] {
    uniqueReviews(items.filter { $0.kind == .review }.sorted { ($0.date, $0.id) > ($1.date, $1.id) })
  }

  func sourceTitle(_ connection: ServiceConnection) -> String {
    let service = connection.kind.rawValue
    if service != connection.name { return service + " · " + connection.name }
    if connection.kind == .github, let login = snapshots[connection.id]?.account, !login.isEmpty {
      return service + " · @" + login
    }
    return service
  }

  // A token per organization and a repository-specific connection can see the same request.
  private func uniqueReviews(_ entries: [InboxItem], excluding current: InboxItem? = nil) -> [InboxItem] {
    let github = Set(connections(for: [.github]).map(\.id))
    func key(_ item: InboxItem) -> String {
      guard item.kind == .review, github.contains(item.connectionID),
            let login = snapshots[item.connectionID]?.account, !login.isEmpty, let url = item.url else {
        return item.id
      }
      return login.lowercased() + "/" + url.absoluteString.lowercased()
    }
    var seen = Set<String>()
    if let current { seen.insert(key(current)) }
    return entries.filter { seen.insert(key($0)).inserted }
  }
  var mentions: [InboxItem] {
    items.filter { $0.kind == .mention && !preferences.dismissed.contains($0.id) }.sorted { $0.date > $1.date }
  }
  var dismissed: [InboxItem] {
    items.filter { $0.kind == .mention && preferences.dismissed.contains($0.id) }.sorted { $0.date > $1.date }
  }
  var watched: [InboxItem] {
    items.filter { $0.thread.map(preferences.watching.contains) == true }.sorted { $0.date > $1.date }
  }
  var sent: [InboxItem] {
    items.filter { $0.kind == .sent && $0.thread.map(preferences.watching.contains) != true }
      .sorted { $0.date > $1.date }
  }
  var meetings: [InboxItem] {
    items.filter { $0.kind == .event }.sorted { $0.date < $1.date }
  }
  func events(on day: Date) -> [InboxItem] {
    guard let date = Calendar.current.dateInterval(of: .day, for: day) else { return [] }
    return meetings.filter { $0.date < date.end && ($0.end ?? $0.date) > date.start }
  }

  func matching(_ item: InboxItem) -> [InboxItem] {
    guard !item.references.isEmpty else { return [] }
    let matches = items.filter {
      $0.id != item.id && !$0.references.isDisjoint(with: item.references)
        && !preferences.dismissed.contains($0.id)
    }.sorted { $0.date > $1.date }
    return uniqueReviews(matches, excluding: item)
  }

  func connections(for kinds: Set<ServiceKind>) -> [ServiceConnection] {
    connections.filter { kinds.contains($0.kind) }
  }

  func count(_ total: Int, for kinds: Set<ServiceKind>) -> String {
    let selected = connections(for: kinds)
    guard !selected.isEmpty else { return "–" }
    if selected.contains(where: { snapshots[$0.id]?.complete != true }) {
      return total == 0 ? "…" : "要確認"
    }
    return String(total)
  }

  func hasLogin(_ connection: ServiceConnection) -> Bool {
    tokens[connection.id] != nil || connection.keepLogin
  }

  private func persist(_ next: ServicePreferences) throws {
    guard readable else { throw MantaError("サービス設定の保存を停止しています。") }
    try FileManager.default.createDirectory(at: file.deletingLastPathComponent(),
                                            withIntermediateDirectories: true,
                                            attributes: [.posixPermissions: 0o700])
    try JSONEncoder().encode(next).write(to: file, options: .atomic)
    preferences = next
  }

  @discardableResult
  func configure(_ input: ServiceConnection, token: String) throws -> ServiceConnection {
    guard readable else { throw MantaError("サービス設定を読み込めません。") }
    let value = try input.validated()
    let prior = connections.first { $0.id == value.id }
    if let prior, prior.identity != value.identity {
      throw MantaError("接続先を変更するときは別の接続を追加してください。")
    }
    let supplied = token.trimmingCharacters(in: .whitespacesAndNewlines)
    var login = supplied.isEmpty ? tokens[value.id] : supplied
    if login == nil, let prior, prior.keepLogin { login = try ServiceLogin.read(prior) }
    guard let login, !login.isEmpty else { throw MantaError("認証情報を入力してください。") }
    var next = preferences
    if let index = next.connections.firstIndex(where: { $0.id == value.id }) {
      next.connections[index] = value
    } else {
      next.connections.append(value)
    }
    if let prior, prior.kind == .slack {
      let allowed = Set(value.scopes)
      next.watching = next.watching.filter { $0.connectionID != value.id || allowed.contains($0.channel) }
    }
    if value.keepLogin { try ServiceLogin.store(login, for: value) }
    do {
      try persist(next)
    } catch {
      if value.keepLogin && prior?.keepLogin != true { try? ServiceLogin.remove(value) }
      throw error
    }
    reset(value.id)
    tokens[value.id] = login
    if let prior, prior.keepLogin && !value.keepLogin { try ServiceLogin.remove(prior) }
    error = nil
    return value
  }

  func disconnect(_ connection: ServiceConnection) throws {
    guard let current = connections.first(where: { $0.id == connection.id }) else { return }
    let id = current.id
    var next = preferences
    next.connections.removeAll { $0.id == id }
    next.dismissed = next.dismissed.filter { !$0.hasPrefix(id.uuidString + "/") }
    next.watching = next.watching.filter { $0.connectionID != id }
    if current.keepLogin { try ServiceLogin.remove(current) }
    try persist(next)
    reset(id)
    error = nil
  }

  private func reset(_ id: UUID) {
    tasks[id]?.cancel()
    tasks[id] = nil
    revisions[id] = nil
    tokens[id] = nil
    nextCheck[id] = nil
    loading.remove(id)
    snapshots[id] = nil
  }

  func dismiss(_ item: InboxItem, _ dismissed: Bool) {
    guard item.kind == .mention, snapshots[item.connectionID]?.items.contains(item) == true else { return }
    var next = preferences
    if dismissed { next.dismissed.insert(item.id) } else { next.dismissed.remove(item.id) }
    do { try persist(next) } catch { self.error = error.localizedDescription }
  }

  func track(_ watch: ThreadWatch, _ active: Bool) {
    var next = preferences
    if active {
      guard snapshots[watch.connectionID]?.items.contains(where: { $0.kind == .sent && $0.thread == watch }) == true
      else { return }
      next.watching.insert(watch)
    } else { next.watching.remove(watch) }
    do { try persist(next) } catch { self.error = error.localizedDescription }
  }

  func refresh(_ id: UUID? = nil, force: Bool = true, now: Date = Date()) {
    for connection in connections where id == nil || id == connection.id {
      let key = connection.id
      guard !loading.contains(key), (snapshots[key]?.retryAfter ?? .distantPast) <= now,
        force || (nextCheck[key] ?? .distantPast) <= now else { continue }
      let revision = UUID()
      revisions[key] = revision
      loading.insert(key)
      let sessionToken = tokens[key]
      let prior = snapshots[key] ?? ServiceSnapshot()
      let watching = preferences.watching
      tasks[key] = Task { [weak self, transport] in
        let fresh: ServiceSnapshot
        do {
          let token: String
          if let sessionToken { token = sessionToken }
          else if connection.keepLogin {
            token = try await Task.detached { try ServiceLogin.read(connection) }.value
          } else {
            throw ServiceFailure(message: "接続を編集して今回の認証情報を入力してください。")
          }
          let client = try ServiceClient(connection: connection, token: token, transport: transport, now: now)
          fresh = try await client.fetch(watching: watching)
        } catch {
          let failure = ServiceClient.failure(error)
          var stale = prior
          stale.warning = failure.message
          stale.retryAfter = failure.retryAfter
          fresh = stale
        }
        guard let self, self.revisions[key] == revision, !Task.isCancelled else { return }
        self.snapshots[key] = fresh
        self.nextCheck[key] = now.addingTimeInterval(300)
        self.loading.remove(key)
        self.tasks[key] = nil
      }
    }
  }
  #if MANTA_PREVIEW
  func preview(_ connections: [ServiceConnection], _ items: [InboxItem], at: Date, warnings: [UUID: String] = [:]) {
    preferences.connections = connections
    for connection in connections {
      snapshots[connection.id] = ServiceSnapshot(
        items: items.filter { $0.connectionID == connection.id }, checkedAt: at,
        account: connection.kind == .github ? "akari" : connection.name,
        warning: warnings[connection.id])
    }
  }
  #endif
}
