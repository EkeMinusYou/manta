import AppKit
import Combine
import Network

@MainActor
final class BrowserSignIn: ObservableObject {
  @Published var running = false
  @Published var grant: BrowserGrant?
  @Published var warning: String?
  private var attempt: BrowserOAuth.Attempt?
  private var listener: NWListener?
  private var timeout: Task<Void, Never>?
  private var exchange: Task<Void, Never>?
  private var active = UUID()
  private var clients = [NWConnection]()

  func cancel() {
    active = UUID()
    listener?.cancel()
    listener = nil
    attempt = nil
    clients.forEach { $0.cancel() }
    clients.removeAll()
    timeout?.cancel()
    exchange?.cancel()
    running = false
  }

  func start(_ oauth: BrowserOAuth, transport: @escaping ServiceTransport = ServiceClient.live,
             open: @escaping (URL) -> Bool = { NSWorkspace.shared.open($0) },
             activate: @escaping @MainActor () -> Void = { NSApp.activate() }) throws {
    cancel()
    warning = nil
    let key = active
    let params = NWParameters.tcp
    let port: NWEndpoint.Port = oauth.connection.kind == .calendar ? .any : NWEndpoint.Port(rawValue: BrowserOAuth.port)!
    params.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: port)
    let server = try NWListener(using: params)
    running = true
    listener = server
    server.stateUpdateHandler = { [weak self, weak server] state in
      Task { @MainActor in
        guard let self, let server, self.active == key, self.listener === server else { return }
        switch state {
        case .ready:
          guard let number = server.port?.rawValue else { self.fail(); return }
          let attempt = BrowserOAuth.Attempt(redirect: BrowserOAuth.redirect(oauth.connection.kind, port: number))
          self.attempt = attempt
          if !open(oauth.url(attempt)) { self.fail() }
        case .failed: self.fail()
        default: break
        }
      }
    }
    server.newConnectionHandler = { [weak self] client in
      Task { @MainActor in
        guard let self, self.active == key, self.listener != nil, self.clients.count < 12, let attempt = self.attempt
        else { client.cancel(); return }
        self.clients.append(client)
        client.start(queue: .main)
        self.receive(client, Data(), attempt, oauth, key, transport, activate)
      }
    }
    server.start(queue: .main)
    timeout = Task { [weak self] in
      try? await Task.sleep(for: .seconds(180))
      guard !Task.isCancelled, let self, self.active == key else { return }
      self.cancel()
      self.warning = "時間切れです。再度ログインしてください。"
    }
  }

  private func fail() {
    cancel()
    warning = "ブラウザ認証を開始できません。ほかの接続を閉じて再度お試しください。"
  }

  private func receive(_ client: NWConnection, _ data: Data, _ attempt: BrowserOAuth.Attempt,
                       _ oauth: BrowserOAuth, _ key: UUID, _ transport: @escaping ServiceTransport,
                       _ activate: @escaping @MainActor () -> Void) {
    client.receive(minimumIncompleteLength: 1, maximumLength: 8192) { [weak self] chunk, _, done, error in
      Task { @MainActor in
        guard let self, self.active == key, self.listener != nil else { client.cancel(); return }
        guard let chunk, error == nil else {
          self.clients.removeAll { $0 === client }
          client.cancel()
          return
        }
        let buffer = data + chunk
        if buffer.count < 16384 && !done && buffer.range(of: Data("\r\n\r\n".utf8)) == nil {
          self.receive(client, buffer, attempt, oauth, key, transport, activate)
          return
        }
        self.clients.removeAll { $0 === client }
        guard let code = attempt.callback(String(decoding: buffer, as: UTF8.self)) else { client.cancel(); return }
        self.listener?.cancel()
        self.listener = nil
        let reply = "HTTP/1.1 200 OK\r\nContent-Type: text/plain; charset=utf-8\r\nCache-Control: no-store\r\nConnection: close\r\n\r\nManta に戻って接続を確認してください。このタブは閉じられます。"
        client.send(content: Data(reply.utf8), completion: .contentProcessed { _ in client.cancel() })
        guard !code.isEmpty else {
          self.cancel()
          self.warning = "承認されませんでした。再度ログインできます。"
          return
        }
        self.exchange = Task { [weak self] in
          do {
            let grant = try await oauth.exchange(.login(attempt, code), transport: transport)
            guard let self, self.active == key else { return }
            self.cancel()
            self.grant = grant
            activate()
          } catch {
            guard let self, self.active == key else { return }
            self.cancel()
            self.warning = "認証できませんでした。アプリの設定を確認して再度お試しください。"
          }
        }
      }
    }
  }
}
