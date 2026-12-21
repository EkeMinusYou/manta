import Foundation

extension ServiceClient {
  private struct GoogleCredentials: Decodable {
    let client_id: String
    let client_secret: String?
    let refresh_token: String
  }
  private struct GoogleAccess: Decodable { let access_token: String }
  private struct EventPage: Decodable {
    let items: [Event]
    let nextPageToken: String?
    let summary: String?
  }
  private struct Event: Decodable {
    struct When: Decodable {
      let date: String?
      let dateTime: String?

      func resolved(_ calendar: Calendar) -> Date? {
        if let dateTime {
          let iso = ISO8601DateFormatter()
          if let time = iso.date(from: dateTime) { return time }
          iso.formatOptions.insert(.withFractionalSeconds)
          return iso.date(from: dateTime)
        }
        guard let parts = date?.split(separator: "-").compactMap({ Int($0) }), parts.count == 3
        else { return nil }
        return calendar.date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2]))
      }
    }
    struct Attendee: Decodable {
      let isSelf: Bool?
      let responseStatus: String?
      enum CodingKeys: String, CodingKey {
        case isSelf = "self"
        case responseStatus
      }
    }
    let id: String
    let summary: String?
    let htmlLink: String?
    let status: String?
    let start: When?
    let end: When?
    let location: String?
    let description: String?
    let attendees: [Attendee]?
  }

  private func googleAccess() async throws -> String {
    guard token.hasPrefix("{") else { return token }
    guard let key = try? JSONDecoder().decode(GoogleCredentials.self, from: Data(token.utf8)),
          !key.client_id.isEmpty, !key.refresh_token.isEmpty
    else { throw ServiceFailure(message: "Google の OAuth 認証情報を確認してください。") }
    guard let endpoint = URL(string: "https://oauth2.googleapis.com/token") else { throw URLError(.badURL) }
    var request = URLRequest(url: endpoint)
    request.httpMethod = "POST"
    request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
    var fields = URLComponents()
    var items = [
      URLQueryItem(name: "client_id", value: key.client_id),
      URLQueryItem(name: "refresh_token", value: key.refresh_token),
      URLQueryItem(name: "grant_type", value: "refresh_token")
    ]
    if let secret = key.client_secret { items.append(URLQueryItem(name: "client_secret", value: secret)) }
    fields.queryItems = items
    request.httpBody = fields.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%2B").data(using: .utf8)
    let (access, _): (GoogleAccess, _) = try await send(request)
    return access.access_token
  }

  func calendarEvents() async throws -> ServiceSnapshot {
    let calendar = Calendar(identifier: .gregorian)
    let from = calendar.startOfDay(for: now)
    guard let until = calendar.date(byAdding: .day, value: 7, to: from) else {
      throw ServiceFailure(message: "カレンダーの取得範囲を確認できませんでした。")
    }
    let bearer = try await googleAccess()
    var result = ServiceSnapshot(checkedAt: now)
    var seen = Set<String>()
    for source in connection.scopes {
      var params = [
        "timeMin": from.ISO8601Format(), "timeMax": until.ISO8601Format(),
        "singleEvents": "true", "orderBy": "startTime", "showDeleted": "false", "maxResults": "250",
        "timeZone": calendar.timeZone.identifier,
        "fields": "summary,nextPageToken,items(id,summary,status,start,end,htmlLink,location,description,attendees(self,responseStatus))"
      ]
      for page in 1...10 {
        let (events, _): (EventPage, _) = try await get("calendars/" + source + "/events",
                                                         query: params, bearer: bearer)
        let name = events.summary ?? source
        if result.account.isEmpty { result.account = name }
        for event in events.items where event.status != "cancelled" {
          let rsvp = event.attendees?.first { $0.isSelf == true }?.responseStatus
          if rsvp == "declined" { continue }
          guard let start = event.start?.resolved(calendar), let end = event.end?.resolved(calendar),
            end > start else {
            result.warning = "日時を読み取れない予定があります。"
            continue
          }
          let id = connection.id.uuidString + "/" + source + "/" + event.id
          guard seen.insert(id).inserted else { continue }
          let url = event.htmlLink.flatMap(URL.init(string:)).flatMap {
            ServiceConnection.secure($0) && ["calendar.google.com", "www.google.com"].contains($0.host)
              ? $0 : nil
          }
          let references = InboxItem.pullLinks(in: event.description ?? "")
            .union(InboxItem.pullLinks(in: event.summary ?? ""))
            .union(InboxItem.pullLinks(in: event.location ?? ""))
          result.items.append(InboxItem(
            id: id, connectionID: connection.id, kind: .event, scope: name, title: event.summary ?? "予定",
            detail: event.location ?? "", date: start, url: url, end: end, allDay: event.start?.date != nil,
            tentative: rsvp == "tentative" || rsvp == "needsAction" || event.status == "tentative",
            references: references))
        }
        guard let token = events.nextPageToken, !token.isEmpty else { break }
        params["pageToken"] = token
        if page == 10 { result.warning = "予定の一部を取得できませんでした。" }
      }
    }
    return result
  }
}
