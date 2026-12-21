import Foundation

extension ServiceClient {
  private struct User: Decodable { let login: String }
  private struct Pull: Decodable {
    let number: Int
    let title: String
    let requested_reviewers: [User]?
    let user: User?
    let updated_at: String?
    let draft: Bool?
    let state: String?
  }

  func reviews() async throws -> ServiceSnapshot {
    let (me, _): (User, _) = try await get("user")
    guard !me.login.isEmpty else { throw ServiceFailure(message: "ユーザーを確認できませんでした。") }
    let github = connection.kind == .github
    let limit = github ? 100 : 30
    var result = ServiceSnapshot(checkedAt: now, account: me.login)
    let site = github ? "https://github.com" : connection.server
    let base = site.hasSuffix("/") ? String(site.dropLast()) : site
    let iso = ISO8601DateFormatter()
    var seen = Set<String>()
    for repo in connection.scopes {
      var found = Set<Int>()
      for page in 1...20 {
        let (pulls, response): ([Pull], _) = try await get(
          "repos/" + repo + "/pulls",
          query: ["state": "open", "page": String(page), github ? "per_page" : "limit": String(limit)])
        let count = found.count
        for pull in pulls where found.insert(pull.number).inserted {
          guard pull.state == nil || pull.state == "open" else { continue }
          guard let reviewers = pull.requested_reviewers else {
            result.warning = "依頼先が確認できない PR があります。リポジトリでレビュー依頼を確認してください。"
            continue
          }
          guard reviewers.contains(where: {
            $0.login.caseInsensitiveCompare(me.login) == .orderedSame
          }) else { continue }
          let link = base + "/" + repo + (github ? "/pull/" : "/pulls/") + String(pull.number)
          let id = connection.id.uuidString + "/" + link.lowercased()
          guard seen.insert(id).inserted else { continue }
          let label = [pull.draft == true ? "下書き" : nil, pull.user?.login].compactMap { $0 }
          let item = InboxItem(
            id: id, connectionID: connection.id, kind: .review,
            scope: "\(repo) #\(pull.number)", title: pull.title, detail: label.joined(separator: " · "),
            date: pull.updated_at.flatMap(iso.date) ?? now, url: URL(string: link), references: [link])
          result.items.append(item)
        }
        let links = response.value(forHTTPHeaderField: "Link")
        let total = Int(response.value(forHTTPHeaderField: "X-Total-Count") ?? "")
        let more = links.map { $0.contains("rel=\"next\"") }
          ?? total.map { found.count < $0 } ?? (pulls.count == limit)
        if !more { break }
        if page == 20 || count == found.count {
          result.warning = "未確認のページがあります。リポジトリで残りを確認してください。"
          break
        }
      }
    }
    return result
  }
}
