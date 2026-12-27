import Combine
import CryptoKit
import Foundation

struct RuntimeRequest: Codable {
  enum Operation: Codable {
    case connect, poll
    case create(String, String)
    case select(String)
    case update(String, String, String)
    case delete(String, String?)
    case perform(String, String, DeskPage, RuntimeCommand)
  }
  var version: Int = 1
  var operation: Operation
  var revisions: [String: UUID] = [:]
  // Older clients omit this field and always receive complete snapshots.
  var known: [String: RuntimeVersions]?
}

struct RuntimeReply: Codable {
  var states: [String: RuntimeState] = [:]
  var problem: String?
  var pid = getpid()
}

extension RuntimeSocket {
  var binary: URL { root.appendingPathComponent("MantaRuntime") }

  func install(from source: URL, expecting digest: SHA256.Digest? = nil) throws {
    try prepareDirectory()
    let temp = root.appendingPathComponent(".runtime-" + UUID().uuidString)
    try FileManager.default.copyItem(at: source, to: temp)
    defer { try? FileManager.default.removeItem(at: temp) }
    if let digest, try Self.digest(temp) != digest { throw Self.unavailable }
    guard rename(temp.path, binary.path) == 0 else { throw Self.unavailable }
  }

  static func digest(_ file: URL) throws -> SHA256.Digest {
    SHA256.hash(data: try Data(contentsOf: file, options: .mappedIfSafe))
  }

  func connect() throws -> RuntimeReply {
    let request = RuntimeRequest(operation: .connect)
    if let result = try? exchange(request) { return result }
    // A busy or incompatible host must never be replaced by a second writer.
    try prepareDirectory()
    let launch = try? acquire("runtime.launch")
    defer { if let launch { close(launch) } }
    if launch != nil {
      if let result = try? exchange(request) { return result }
      if let lock = try? acquire("runtime.lock") {
        let source = URL(fileURLWithPath: Self.executable)
        do {
          defer { close(lock) }
          try install(from: source)
        }
        let process = Process()
        process.executableURL = binary
        process.arguments = ["--manta-runtime", source.path]
        process.currentDirectoryURL = root
        process.standardInput = FileHandle.nullDevice
        process.standardOutput = FileHandle.nullDevice
        process.standardError = FileHandle.nullDevice
        try process.run()
      }
    }
    for _ in 0..<100 {
      Thread.sleep(forTimeInterval: 0.05)
      if let reply = try? exchange(request) { return reply }
    }
    throw Self.unavailable
  }
}

@MainActor
final class RuntimeHost {
  let profiles: ProfileController
  private var observers = [String: AnyCancellable]()
  private var updatePending: SHA256.Digest?
  private var nextTick = Date.distantPast
  private let socket: RuntimeSocket
  private let source: URL

  init(profiles: ProfileController, source: URL) {
    self.profiles = profiles
    self.source = source
    socket = RuntimeSocket(root: profiles.root)
    observe()
  }

  private func observe() {
    observers = observers.filter { profiles.stores[$0.key] != nil }
    for (id, store) in profiles.stores where observers[id] == nil {
      observers[id] = store.objectWillChange
        .merge(with: store.scheduler.objectWillChange, store.usage.objectWillChange)
        .sink { [weak store] in store?.runtimeRevision = UUID() }
    }
  }

  var canUpdate: Bool {
    profiles.stores.values.allSatisfy {
      $0.turns.isEmpty && $0.pending.isEmpty && $0.outbox.values.allSatisfy(\.isEmpty)
        && $0.worktreeCleanupActivity == nil && !$0.library.jobs.contains(where: \.active)
        && !$0.scheduler.runs.contains { $0.finishedAt == nil }
        && !($0.library.goals ?? [:]).values.contains { $0.state == .running }
    }
  }

  func handle(_ request: RuntimeRequest) -> RuntimeReply {
    var reply = RuntimeReply()
    if case .connect = request.operation, let next = try? RuntimeSocket.digest(source) {
      updatePending = next == (try? RuntimeSocket.digest(socket.binary)) ? nil : next
    }
    guard request.version == 1 else {
      return RuntimeReply(problem: "Runtime の更新を待ってから再接続してください。")
    }
    do {
      switch request.operation {
      case .connect:
        profiles.load()
        reply.problem = profiles.error
      case .poll: break
      case .create(let name, let symbol): try profiles.create(name: name, symbol: symbol)
      case .select(let id): try profiles.select(id)
      case .update(let id, let name, let symbol):
        try profiles.update(id: id, name: name, symbol: symbol)
      case .delete(let id, let next): try profiles.deleteCurrent(id: id, switchingTo: next)
      case .perform(let id, let selected, let page, let action):
        guard let store = profiles.stores[id],
          selected.isEmpty || store.library.conversation(selected) != nil
        else {
          throw MantaError("プロフィールと担当を確認してください。")
        }
        store.error = nil
        store.selected = selected
        store.page = page
        if try !store.perform(action) {
          reply.problem = store.error ?? store.scheduler.error ?? "状態が変わりました。内容を確認してください。"
        }
      }
    } catch { reply.problem = error.localizedDescription }
    observe()
    for (id, store) in profiles.stores where request.revisions[id] != store.runtimeRevision {
      reply.states[id] = RuntimeState(store, known: request.known?[id])
    }
    return reply
  }

  func tick() {
    if let digest = updatePending, canUpdate {
      updatePending = nil
      do {
        // Only install the build seen at connection time. A second replacement needs a new handshake.
        try socket.install(from: source, expecting: digest)
        let args = [socket.binary.path, "--manta-runtime", source.path].map { strdup($0) } + [nil]
        defer { args.forEach { free($0) } }
        execv(socket.binary.path, args)
        throw RuntimeSocket.unavailable
      } catch {
        profiles.active?.error = "Runtime を更新できませんでした。Manta を開き直してください。"
      }
    }
    if nextTick <= Date() {
      nextTick = Date().addingTimeInterval(15)
      profiles.tick(refreshServices: false)
    }
  }

  static func run(root: URL, source: URL, skills: URL?) throws -> Never {
    let socket = RuntimeSocket(root: root)
    guard RuntimeSocket.executable == socket.binary.resolvingSymlinksInPath().path,
      try RuntimeSocket.digest(socket.binary) == RuntimeSocket.digest(source)
    else {
      throw RuntimeSocket.unavailable
    }
    let listener = try socket.listenExclusively()
    let profiles = ProfileController(root: root, skillDirectory: skills)
    let host = RuntimeHost(profiles: profiles, source: source)
    socket.serve(listener.fd, app: source.path, handle: host.handle)
    host.tick()
    Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { _ in
      Task { @MainActor in host.tick() }
    }
    RunLoop.main.run()
    exit(0)
  }
}
