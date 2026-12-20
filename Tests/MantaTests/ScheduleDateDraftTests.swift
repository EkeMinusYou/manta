import Foundation
import Testing

@testable import Manta

struct ScheduleDateDraftTests {
  private func calendar(_ zone: String = "Asia/Tokyo") throws -> Calendar {
    var value = Calendar(identifier: .gregorian)
    value.timeZone = try #require(TimeZone(identifier: zone))
    value.firstWeekday = 1
    return value
  }

  @Test func unchangedDateRetainsTheOriginalInstantAndBrowsingDoesNotCommit() throws {
    let zone = try calendar()
    let start = try #require(zone.date(from: DateComponents(
      year: 2026, month: 12, day: 22, hour: 15, minute: 3, second: 39)))
    var draft = ScheduleDateDraft(date: start, calendar: zone)
    #expect(draft.day == "2026/12/22")
    #expect(draft.time == "15:03")
    #expect(draft.result == start)
    draft.browse(1)
    #expect(draft.monthTitle == "2027年1月")
    #expect(draft.cells.count == 36)
    #expect(draft.result == start)
    draft.choose(try #require(draft.cells.compactMap { $0 }.first))
    #expect(draft.day == "2027/01/01")
    #expect(draft.time == "15:03")
    #expect(draft.result == zone.date(from: DateComponents(
      year: 2027, month: 1, day: 1, hour: 15, minute: 3)))
  }

  @Test func datesFollowTheStartOfTheWeekAndAllowLeapDays() throws {
    var zone = try calendar()
    zone.firstWeekday = 2
    var draft = ScheduleDateDraft(date: .now, calendar: zone)
    draft.day = "２０２８／０２／２９"
    draft.time = "９：３０"
    draft.showSelection()
    #expect(draft.monthTitle == "2028年2月")
    #expect(draft.weekdays.first == "月")
    #expect(draft.cells[0] == nil)
    #expect(draft.cells[1] != nil)
    #expect(draft.cells.compactMap { $0 }.count == 29)
    #expect(draft.result == zone.date(from: DateComponents(
      year: 2028, month: 2, day: 29, hour: 9, minute: 30)))
  }

  @Test func malformedNumbersAndRolledDatesAreRejected() throws {
    var draft = ScheduleDateDraft(date: .now, calendar: try calendar())
    for bad in ["2026/2/29", "2026/4/31", "2026//1", "0/1/1", "2026/13/1", "2026/1/1/1"] {
      draft.day = bad
      #expect(draft.result == nil)
    }
    draft.day = "2026/12/1"
    for bad in ["24:00", "13:60", "09", "9:", "00:30:30", "-1:00", "01:02x"] {
      draft.time = bad
      #expect(draft.result == nil)
    }
  }

  @Test func daylightSavingGapIsRejectedAndAmbiguousOriginalTimeIsKept() throws {
    let local = try calendar("America/Los_Angeles")
    let utc = try calendar("UTC")
    let secondOccurrence = try #require(utc.date(from: DateComponents(
      year: 2026, month: 11, day: 1, hour: 9, minute: 30)))
    var draft = ScheduleDateDraft(date: secondOccurrence, calendar: local)
    #expect(draft.time == "01:30")
    #expect(draft.result == secondOccurrence)
    draft.day = "2026/03/08"
    draft.time = "02:30"
    #expect(draft.result == nil)
    draft.time = "03:30"
    #expect(draft.result == utc.date(from: DateComponents(
      year: 2026, month: 3, day: 8, hour: 10, minute: 30)))
  }
}
