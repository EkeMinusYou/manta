import Foundation

extension ServiceClient {
  private struct SlackMessage: Decodable {
    let ts: String
    let user: String?
    let text: String?
    let reply_count: Int?
    let thread_ts: String?
    let subtype: String?
    var time: TimeInterval { Double(ts) ?? 0 }
  }

  private struct SlackResponse: Decodable {
    struct Metadata: Decodable { let next_cursor: String? }
    let ok: Bool
    let error: String?
    let user_id: String?
    let bot_id: String?
    let team: String?
    let url: String?
    let messages: [SlackMessage]?
    let has_more: Bool?
    let response_metadata: Metadata?
  }

  private func slackAPI(_ method: String, _ parameters: [String: String]) async throws -> SlackResponse {
    let (page, _): (SlackResponse, _) = try await get(method, query: parameters)
    guard page.ok else {
      switch page.error {
      case "missing_scope", "not_allowed_token_type":
        throw ServiceFailure(message: "Slack のユーザートークンと履歴の読み取り権限を確認してください。")
      case "channel_not_found", "not_in_channel":
        throw ServiceFailure(message: "チャンネル ID と参加状況を確認してください。")
      default: throw ServiceFailure(message: "Slack の認証または対象を確認してください。")
      }
    }
    return page
  }

  private func messages(
    _ method: String, parameters: [String: String], limit: Int
  ) async throws -> (entries: [SlackMessage], partial: Bool) {
    var query = parameters
    query["limit"] = "100"
    var entries = [SlackMessage]()
    for _ in 0..<limit {
      let page = try await slackAPI(method, query)
      guard let messages = page.messages else {
        throw ServiceFailure(message: "Slack の履歴を読み取れませんでした。")
      }
      entries.append(contentsOf: messages)
      guard let cursor = page.response_metadata?.next_cursor, !cursor.isEmpty else {
        return (entries, page.has_more == true)
      }
      query["cursor"] = cursor
    }
    return (entries, true)
  }

  func slack(watching: Set<ThreadWatch>) async throws -> ServiceSnapshot {
    let identity = try await slackAPI("auth.test", [:])
    guard identity.bot_id == nil else {
      throw ServiceFailure(message: "自分宛ての投稿を確認するには Slack のユーザートークンを使用してください。")
    }
    guard let me = identity.user_id, !me.isEmpty,
      let site = identity.url.flatMap(URL.init(string:)), ServiceConnection.secure(site),
      site.host?.hasSuffix(".slack.com") == true
    else { throw ServiceFailure(message: "Slack のワークスペースと本人の ID を確認できません。") }
    let cutoff = now.addingTimeInterval(-7 * 86400).timeIntervalSince1970
    let partial = "直近7日間の一部のみ取得しました。残りは Slack で確認してください。"
    var result = ServiceSnapshot(checkedAt: now, account: (identity.team ?? "") + " · " + me)
    var seen = Set<String>()
    var remaining = 40
    for channel in connection.scopes {
      let history = try await messages(
        "conversations.history", parameters: ["channel": channel, "oldest": String(Int(cutoff))], limit: 5)
      if history.partial { result.warning = partial }
      let roots = history.entries.filter { $0.thread_ts == nil || $0.thread_ts == $0.ts }
      var threads = Dictionary(roots.map { ($0.ts, [$0]) }, uniquingKeysWith: { left, _ in left })
      let pinned = watching.filter { $0.connectionID == connection.id && $0.channel == channel }
      let known = Set(pinned.map(\.parent))
      var expanded = known
      expanded.formUnion(roots.filter { ($0.reply_count ?? 0) > 0 }.map(\.ts))
      expanded.formUnion(history.entries.compactMap(\.thread_ts))
      // Never infer an unanswered mention from a parent without its full thread.
      for parent in expanded { threads[parent] = nil }
      // A mention can be in a reply even when the parent never mentioned the owner.
      for parent in expanded.sorted(by: { a, b in
        if known.contains(a) != known.contains(b) { return known.contains(a) }
        return a > b
      }) {
        guard remaining > 0 else { result.warning = partial; break }
        remaining -= 1
        let thread = try await messages(
          "conversations.replies", parameters: ["channel": channel, "ts": parent], limit: 5)
        guard !thread.partial, thread.entries.contains(where: { $0.ts == parent }) else {
          result.warning = partial
          continue
        }
        threads[parent] = thread.entries.filter { $0.ts == parent || $0.thread_ts == nil || $0.thread_ts == parent }
      }
      for (parent, entries) in threads {
        let ordered = entries.filter {
          $0.subtype != "message_deleted" && $0.time.isFinite && $0.time > 0
        }.sorted { $0.time < $1.time }
        let lastMine = ordered.last(where: { $0.user == me })?.time ?? 0
        for entry in ordered {
          guard let user = entry.user, let text = entry.text, !text.isEmpty else { continue }
          let watch = ThreadWatch(connectionID: connection.id, channel: channel,
                                  parent: parent, message: entry.ts)
          if entry.time < cutoff && !watching.contains(watch) { continue }
          let mine = user == me
          guard mine || (entry.time > lastMine && text.contains("<@\(me)>")),
            seen.insert(watch.id).inserted else { continue }
          let reply = mine ? ordered.last(where: {
            $0.time > entry.time && $0.user != nil && $0.user != me
          })?.text : nil
          let suffix = entry.ts.replacingOccurrences(of: ".", with: "")
          let url = site.appending(path: "archives/\(channel)/p\(suffix)")
          result.items.append(InboxItem(
            id: watch.id, connectionID: connection.id, kind: mine ? .sent : .mention, scope: channel,
            title: text.replacingOccurrences(of: "<@\(me)>", with: "あなた"),
            detail: mine ? "あなたの投稿" : "投稿者 " + user,
            date: Date(timeIntervalSince1970: entry.time), url: url, thread: watch,
            response: reply, references: InboxItem.pullLinks(in: text)))
        }
      }
    }
    return result
  }
}
