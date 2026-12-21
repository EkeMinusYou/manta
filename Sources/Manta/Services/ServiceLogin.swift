import Foundation
import LocalAuthentication
import Security

struct ServiceCredentialStore: Sendable {
  let read: @Sendable (ServiceConnection) throws -> String
  let store: @Sendable (String, ServiceConnection) throws -> Void
  let remove: @Sendable (ServiceConnection) throws -> Void

  static let keychain = Self(
    read: { try ServiceLogin.read($0) }, store: { try ServiceLogin.store($0, for: $1) },
    remove: { try ServiceLogin.remove($0) })
}

// These items are opt-in. An unavailable keychain must never interrupt a background refresh.
enum ServiceLogin {
  private static func query(_ connection: ServiceConnection) -> [CFString: Any] {
    let context = LAContext()
    context.interactionNotAllowed = true
    return [
      kSecClass: kSecClassGenericPassword,
      kSecAttrService: "com.ekeminusyou.manta.services",
      kSecAttrAccount: connection.identity,
      kSecUseAuthenticationContext: context,
    ]
  }

  static func read(_ connection: ServiceConnection) throws -> String {
    var search = query(connection)
    search[kSecReturnData] = true
    var value: CFTypeRef?
    guard SecItemCopyMatching(search as CFDictionary, &value) == errSecSuccess,
      let bytes = value as? Data, let text = String(data: bytes, encoding: .utf8)
    else {
      throw ServiceFailure(message: connection.gitHubAccount == nil
        ? "保存した認証情報を利用できません。接続を編集して再入力してください。"
        : "保存した認証情報を利用できません。接続を編集して GitHub にログインし直してください。")
    }
    return text
  }

  static func store(_ token: String, for connection: ServiceConnection) throws {
    var attributes = query(connection)
    let data = Data(token.utf8)
    var status = SecItemUpdate(attributes as CFDictionary, [kSecValueData: data] as CFDictionary)
    if status == errSecItemNotFound {
      attributes[kSecValueData] = data
      attributes[kSecAttrAccessible] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
      status = SecItemAdd(attributes as CFDictionary, nil)
    }
    guard status == errSecSuccess else {
      throw ServiceFailure(message: "キーチェーンに保存できませんでした。保存をオフにすると今回だけ利用できます。")
    }
  }

  static func remove(_ connection: ServiceConnection) throws {
    let status = SecItemDelete(query(connection) as CFDictionary)
    if status != errSecSuccess && status != errSecItemNotFound {
      throw ServiceFailure(message: "保存した認証情報をキーチェーンから削除できませんでした。")
    }
  }
}
