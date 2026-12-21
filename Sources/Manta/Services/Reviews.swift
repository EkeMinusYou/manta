import Foundation

extension ServiceClient {
  private struct User: Decodable {
    let login: String
    let id: Int64?
  }
  private struct PullMarker: Decodable {}
  private struct Pull: Decodable {
    let number: Int
    let title: String
    let requested_reviewers: [User]?
    let user: User?
    let updated_at: String?
    let draft: Bool?
    let state: String?
    let repository_url: String?
    let pull_request: PullMarker?

    var gitHubRepository: String? {
      let prefix = "https://api.github.com/repos/"
      guard let url = repository_url, url.hasPrefix(prefix) else { return nil }
      let name = String(url.dropFirst(prefix.count))
      return ServiceConnection.validRepository(name) ? name : nil
    }
  }

  private struct SearchPage: Decodable {
    let total_count: Int
    let incomplete_results: Bool
    let items: [Pull]
  }

  private struct Installations: Decodable {
    struct Installation: Decodable {
      struct Permissions: Decodable { let pull_requests: String? }
      let permissions: Permissions?
      let suspended_at: String?
      var readable: Bool {
        suspended_at == nil && ["read", "write"].contains(permissions?.pull_requests ?? "")
      }
    }
    let total_count: Int
    let installations: [Installation]
  }

  private func checkInstallation() async throws -> String? {
    let (page, _): (Installations, _) = try await get("user/installations", query: ["per_page": "100"])
    guard page.total_count > 0 else {
      throw ServiceFailure(message: "GitHub App が未インストールです。「Install App」で確認先を選び、再確認してください。")
    }
    let readable = page.installations.filter(\.readable).count
    if readable == 0 && page.total_count <= page.installations.count {
      throw ServiceFailure(message: "GitHub App の停止状態と「Pull requests」の読み取り権限を確認してください。")
    }
    return readable < page.total_count ? "すべてのインストール先で GitHub App の読み取り権限を確認できませんでした。" : nil
  }

  func reviews() async throws -> ServiceSnapshot {
    let (me, _): (User, _) = try await get("user")
    guard !me.login.isEmpty else { throw ServiceFailure(message: "ユーザーを確認できませんでした。") }
    var warning: String?
    if let expected = connection.gitHubAccount {
      guard expected.matches(me.login), expected.id == me.id else {
        throw GitHubAccount.mismatch
      }
      warning = try await checkInstallation()
    }
    if connection.searchesGitHubAccount {
      var snapshot = try await accountReviews(me)
      snapshot.warning = snapshot.warning ?? warning
      return snapshot
    }
    let github = connection.kind == .github
    let limit = github ? 100 : 30
    var result = ServiceSnapshot(checkedAt: now, account: me.login, warning: warning)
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
          let item = reviewItem(pull, in: repo, iso: iso)
          if seen.insert(item.id).inserted { result.items.append(item) }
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

  private func accountReviews(_ me: User) async throws -> ServiceSnapshot {
    var result = ServiceSnapshot(checkedAt: now, account: me.login)
    let iso = ISO8601DateFormatter()
    var seen = Set<String>()
    var received = 0
    var missingOrganizations = false
    let type = connection.gitHubAccount == nil ? "is:pr" : "is:pull-request"
    // GitHub's issue search returns at most 1,000 hits. The user-only qualifier excludes team reviews.
    for page in 1...10 {
      let (batch, response): (SearchPage, _) = try await get("search/issues", query: [
        "q": "\(type) is:open user-review-requested:@me", "sort": "updated", "order": "desc",
        "per_page": "100", "page": String(page)
      ])
      if response.value(forHTTPHeaderField: "X-GitHub-SSO")?.hasPrefix("partial-results") == true {
        missingOrganizations = true
      }
      if batch.incomplete_results {
        result.warning = "GitHub の検索が途中で終了しました。時間をおいて再確認してください。"
      }
      for pull in batch.items {
        guard pull.state == "open", pull.number > 0, pull.pull_request != nil,
              let repo = pull.gitHubRepository else {
          result.warning = "一部の PR を確認できませんでした。GitHub でレビュー依頼を確認してください。"
          continue
        }
        let item = reviewItem(pull, in: repo, iso: iso)
        if seen.insert(item.id).inserted { result.items.append(item) }
      }
      received += batch.items.count
      let next = response.value(forHTTPHeaderField: "Link")?.contains("rel=\"next\"") == true
      if !next && received >= batch.total_count {
        if seen.count < batch.total_count && result.warning == nil {
          result.warning = "検索中にレビュー依頼が変わりました。再確認してください。"
        }
        break
      }
      if page == 10 || batch.items.isEmpty {
        result.warning = "すべての依頼を取得できませんでした。GitHub で確認するか、リポジトリを指定してください。"
        break
      }
    }
    if missingOrganizations {
      result.warning = "一部の組織の依頼を取得できません。GitHub で組織の SSO 承認を確認してください。"
    }
    return result
  }

  private func reviewItem(_ pull: Pull, in repo: String, iso: ISO8601DateFormatter) -> InboxItem {
    let github = connection.kind == .github
    let site = github ? "https://github.com" : connection.server
    let base = site.hasSuffix("/") ? String(site.dropLast()) : site
    let link = base + "/" + repo + (github ? "/pull/" : "/pulls/") + String(pull.number)
    let label = [pull.draft == true ? "下書き" : nil, pull.user?.login].compactMap { $0 }
    return InboxItem(
      id: connection.id.uuidString + "/" + link.lowercased(), connectionID: connection.id, kind: .review,
      scope: "\(repo) #\(pull.number)", title: pull.title, detail: label.joined(separator: " · "),
      date: pull.updated_at.flatMap(iso.date) ?? now, url: URL(string: link), references: [link])
  }
}
