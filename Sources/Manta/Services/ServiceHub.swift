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
  let gitHub: GitHubOAuth
  let gitHubApp: GitHubAppRegistration?
  private let credentials: ServiceCredentialStore
  private var renewing = Set<UUID>()
  private var pendingWrites = Set<UUID>()
  private var readable = true
  private var tokens = [UUID: String]()
  private var tasks = [UUID: Task<Void, Never>]()
  private var nextCheck = [UUID: Date]()
  private var revisions = [UUID: UUID]()

  init(home: URL, profile: ProfileRecord? = nil,
       credentials: (ServiceLogin) -> ServiceCredentialStore = ServiceCredentialStore.keychain,
       gitHubApp: GitHubAppRegistration? = .bundled,
       transport: @escaping ServiceTransport = ServiceClient.live) {
    file = home.appendingPathComponent("services.json")
    self.transport = transport
    self.gitHub = GitHubOAuth(transport: transport)
    self.gitHubApp = gitHubApp
    self.credentials = credentials(ServiceLogin(profile: profile))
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
    tokens[connection.id] != nil || connections.contains { $0.id == connection.id && $0.keepLogin }
  }

  func desktopClient(for value: ServiceConnection) -> DesktopClient? {
    for item in connections where item.kind == value.kind && item.serviceRoot == value.serviceRoot {
      guard let id = item.oauthClientID, value.oauthClientID == nil || value.oauthClientID == id else { continue }
      if value.kind != .calendar { return DesktopClient(client_id: id, client_secret: nil) }
      if let login = tokens[item.id] ?? (item.keepLogin ? try? credentials.read(item) : nil),
         let grant = try? BrowserGrant.load(login, for: item) { return grant.app }
    }
    return nil
  }

  var gitHubClientID: String? {
    if let gitHubApp { return gitHubApp.clientID }
    let ids = Set(connections.compactMap { $0.gitHubAccount?.clientID })
    return ids.count == 1 ? ids.first : nil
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
  func configure(_ input: ServiceConnection, token: String, grant: GitHubGrant? = nil,
                 browserGrant: BrowserGrant? = nil) throws -> ServiceConnection {
    guard readable else { throw MantaError("サービス設定を読み込めません。") }
    let value = try input.validated()
    guard !renewing.contains(value.id) else {
      throw MantaError("認証情報を更新しています。少し待ってから保存してください。")
    }
    let prior = connections.first { $0.id == value.id }
    if let prior, prior.identity != value.identity {
      throw MantaError("接続先を変更するときは別の接続を追加してください。")
    }
    let supplied = token.trimmingCharacters(in: .whitespacesAndNewlines)
    let login: String
    if let browserGrant {
      guard grant == nil, supplied.isEmpty, value.oauthClientID != nil else { throw MantaError("認証方法を確認してください。") }
      login = try browserGrant.stored()
    } else if let grant {
      guard supplied.isEmpty, value.gitHubAccount == grant.account else { throw GitHubAccount.mismatch }
      login = try grant.stored()
    } else if !supplied.isEmpty {
      guard value.gitHubAccount == nil, value.oauthClientID == nil else { throw MantaError("OAuth とトークンは同時に使用できません。") }
      login = supplied
    } else {
      guard let prior, prior.oauthClientID == value.oauthClientID, prior.gitHubAccount == value.gitHubAccount else {
        throw MantaError(value.gitHubAccount == nil ? "認証情報を入力してください。" : "GitHub でログインしてください。")
      }
      if let current = tokens[value.id] { login = current }
      else if prior.keepLogin { login = try credentials.read(prior) }
      else { throw MantaError(value.gitHubAccount == nil ? "認証情報を入力してください。" : "GitHub でログインしてください。") }
    }
    guard !login.isEmpty else { throw MantaError("認証情報を入力してください。") }
    if value.oauthClientID != nil { _ = try BrowserGrant.load(login, for: value) }
    if let account = value.gitHubAccount { _ = try GitHubGrant.load(login, for: account) }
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
    // Persist public metadata first so a failed write never replaces a working secret.
    let previous = preferences
    try persist(next)
    do {
      if value.keepLogin { try credentials.store(login, value) }
      else if let prior, prior.keepLogin { try credentials.remove(prior) }
    } catch {
      try persist(previous)
      throw error
    }
    reset(value.id)
    tokens[value.id] = login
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
    let previous = preferences
    try persist(next)
    if current.keepLogin {
      do { try credentials.remove(current) }
      catch { try persist(previous); throw error }
    }
    reset(id)
    error = nil
  }

  func retireProfile() -> Bool {
    var cleared = readable
    readable = false
    for connection in connections {
      reset(connection.id)
      if connection.keepLogin {
        do { try credentials.remove(connection) }
        catch { cleared = false }
      }
    }
    preferences = ServicePreferences()
    return cleared
  }

  private func reset(_ id: UUID) {
    tasks[id]?.cancel()
    tasks[id] = nil
    revisions[id] = nil
    tokens[id] = nil
    pendingWrites.remove(id)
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

  private func bearer(for connection: ServiceConnection, revision: UUID, at now: Date) async throws -> String {
    let key = connection.id
    let login: String
    if let token = tokens[key] { login = token }
    else if connection.keepLogin {
      login = try await Task.detached { [credentials] in try credentials.read(connection) }.value
    } else if connection.oauthClientID != nil {
      throw ServiceFailure(message: "接続を編集してログインしてください。")
    } else if connection.gitHubAccount != nil {
      throw ServiceFailure(message: "接続を編集して GitHub にログインしてください。")
    } else {
      throw ServiceFailure(message: "接続を編集して今回の認証情報を入力してください。")
    }
    if connection.oauthClientID != nil {
      try Task.checkCancellation()
      var grant = try BrowserGrant.load(login, for: connection)
      if grant.expires.timeIntervalSince(now) < 90 {
        renewing.insert(key)
        defer { renewing.remove(key) }
        let oauth = try BrowserOAuth(connection, app: grant.app)
        grant = try await oauth.exchange(.renew(grant.refresh), transport: transport)
        guard revisions[key] == revision, !Task.isCancelled else { throw CancellationError() }
        tokens[key] = try grant.stored()
        if connection.keepLogin { pendingWrites.insert(key) }
      }
      if pendingWrites.contains(key), let updated = tokens[key] {
        try credentials.store(updated, connection)
        pendingWrites.remove(key)
      }
      return grant.access
    }
    guard let account = connection.gitHubAccount else { return login }
    try Task.checkCancellation()
    var grant = try GitHubGrant.load(login, for: account)
    if try grant.needsRefresh(at: now) {
      renewing.insert(key)
      defer { renewing.remove(key) }
      grant = try await gitHub.renew(grant)
      guard revisions[key] == revision, !Task.isCancelled else { throw CancellationError() }
      // GitHub invalidates the previous refresh token. Retain the replacement even if Keychain is locked.
      tokens[key] = try grant.stored()
      if connection.keepLogin { pendingWrites.insert(key) }
    }
    if pendingWrites.contains(key), let updated = tokens[key] {
      try credentials.store(updated, connection)
      pendingWrites.remove(key)
    }
    return grant.access
  }

  func refresh(_ id: UUID? = nil, force: Bool = true, now: Date = Date()) {
    for connection in connections where id == nil || id == connection.id {
      let key = connection.id
      guard !loading.contains(key), (snapshots[key]?.retryAfter ?? .distantPast) <= now,
        force || (nextCheck[key] ?? .distantPast) <= now else { continue }
      let revision = UUID()
      revisions[key] = revision
      loading.insert(key)
      let prior = snapshots[key] ?? ServiceSnapshot()
      let watching = preferences.watching
      tasks[key] = Task { [weak self, transport] in
        let fresh: ServiceSnapshot
        do {
          guard let token = try await self?.bearer(for: connection, revision: revision, at: now) else { return }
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
