import Foundation

final class CodexAuthentication {
    enum Failure: LocalizedError {
        case login, refresh, accountChanged

        var errorDescription: String? {
            switch self {
            case .login:
                "Codex の連携アカウントで認証できませんでした。CLI のログイン状態を確認してください。"
            case .refresh:
                "Codex の連携アカウントの認証を更新できませんでした。CLI でログインし直してください。"
            case .accountChanged:
                "Codex CLI のログイン先が連携アカウントと異なります。CLI のログイン状態を確認してください。"
            }
        }
    }

    private let source: () throws -> WireObject
    private var accessToken: String?
    private var accountID: String?

    init(source: @escaping () throws -> WireObject) {
        self.source = source
    }

    static func arguments(linked: Bool) -> [String] {
        let store = linked ? "ephemeral" : "file"
        return ["-c", "cli_auth_credentials_store=\"\(store)\"", "app-server"]
    }

    static func initialize(_ wire: AgentWire, authentication: CodexAuthentication?, timeout: TimeInterval = 30) throws {
        var params: WireObject = ["clientInfo": ["name": "manta", "title": "Manta", "version": "0.1.0"]]
        if authentication != nil { params["capabilities"] = ["experimentalApi": true] }
        do {
            _ = try wire.rpc("initialize", params, jsonRPC: false, timeout: timeout)
            try wire.write(["method": "initialized"])
            try authentication?.login(wire, timeout: timeout)
        } catch let failure as Failure {
            throw failure
        } catch {
            if authentication != nil { throw Failure.login }
            throw error
        }
    }

    private func login(_ wire: AgentWire, timeout: TimeInterval) throws {
        let credentials = try tokens(onFailure: .login)
        accountID = credentials.accountID
        accessToken = credentials.accessToken
        let response = try wire.rpc("account/login/start", [
            "type": "chatgptAuthTokens", "accessToken": credentials.accessToken,
            "chatgptAccountId": credentials.accountID
        ], jsonRPC: false, timeout: timeout) { message in
            _ = try self.receive(message, wire: wire)
        }
        guard response["type"] as? String == "chatgptAuthTokens" else { throw Failure.login }
    }

    func receive(_ message: WireObject, wire: AgentWire) throws -> Bool {
        let method = str(message["method"])
        let params = dict(message["params"])
        if method == "account/login/completed", message["id"] == nil {
            guard params["success"] as? Bool == true else { throw Failure.login }
            return true
        }
        guard method == "account/chatgptAuthTokens/refresh", let id = message["id"] else { return false }
        do {
            if let previousAccount = params["previousAccountId"], !(previousAccount is NSNull) {
                guard previousAccount as? String == accountID else { throw Failure.accountChanged }
            }
            let credentials = try tokens(onFailure: .refresh)
            guard credentials.accountID == accountID else { throw Failure.accountChanged }
            guard credentials.accessToken != accessToken else { throw Failure.refresh }
            try wire.write(["id": id, "result": [
                "accessToken": credentials.accessToken, "chatgptAccountId": credentials.accountID
            ]])
            accessToken = credentials.accessToken
        } catch {
            try? wire.write(["id": id, "error": ["code": -32000, "message": "Linked Codex authentication failed."]])
            throw (error as? Failure ?? Failure.refresh)
        }
        return true
    }

    private func tokens(onFailure: Failure) throws -> (accessToken: String, accountID: String) {
        guard let tokens = try? source(),
              let accessToken = tokens["accessToken"] as? String, !accessToken.isEmpty,
              let accountID = tokens["chatgptAccountId"] as? String, !accountID.isEmpty
        else { throw onFailure }
        return (accessToken, accountID)
    }
}
