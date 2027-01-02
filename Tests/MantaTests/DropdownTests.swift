import Foundation
import Testing

@testable import Manta

struct DropdownTests {
  @Test func agentMenuUsesSpaceAroundTheButtonOnItsOwnDisplay() {
    let screen = CGRect(x: -1280, y: 200, width: 1280, height: 800)
    let composer = AgentMenuPlacement(screen: screen, button: CGRect(x: -900, y: 260, width: 110, height: 26), zoom: 1)
    #expect(composer.edge == .bottom)
    #expect(composer.size == CGSize(width: 488, height: 534))
    let settings = AgentMenuPlacement(screen: screen, button: CGRect(x: -500, y: 812, width: 210, height: 36), zoom: 1)
    #expect(settings.edge == .top)
    #expect(settings.size == composer.size)
    let small = AgentMenuPlacement(screen: CGRect(x: 0, y: 0, width: 640, height: 640),
                                   button: CGRect(x: 40, y: 52, width: 80, height: 28), zoom: 1.4)
    #expect(small.size.width * 1.4 <= 600)
    #expect(small.size.height * 1.4 <= 528)
  }

  @Test func optionalDestinationIsARealSelectionAndMissingProjectsCannotBeChosen() {
    let a = Project(path: "/Work/client")
    let b = Project(path: "/Personal/client")
    let old = Project(path: "/Old/client")
    let rows = DropdownOption.destinations([a, b], current: old)
    let choices = DropdownChoices(rows, selection: .some(nil))
    #expect(choices.rows.map(\.id) == [nil, a, b, old])
    #expect(choices.isSelected(rows[0]))
    #expect(choices.confirmed(nil, filtering: false) == rows[0])
    #expect(choices.confirmed(rows[3], filtering: false) == nil)
    #expect(choices.next(from: rows[2], forward: true) == rows[2])
    #expect(choices.next(from: nil, forward: false) == rows[2])
    let results = DropdownChoices(rows, selection: .some(nil), query: "  PERSONAL  ")
    #expect(results.rows == [rows[2]])
    #expect(results.confirmed(nil, filtering: true)?.id == b)
    #expect(results.confirmed(rows[1], filtering: true) == nil)
  }

  @Test func keyboardMovementSkipsDisabledOptionsAndDoesNotWrapIntoDangerousActions() {
    let rows = [
      DropdownOption(1, "one"), DropdownOption(2, "two", enabled: false),
      DropdownOption(3, "three", tone: .destructive),
    ]
    let menu = DropdownChoices(rows, selection: nil)
    #expect(menu.next(from: rows[0], forward: true) == rows[2])
    #expect(menu.next(from: rows[2], forward: false) == rows[0])
    #expect(menu.next(from: rows[0], forward: false) == rows[0])
    #expect(menu.confirmed(nil, filtering: false) == nil)
    #expect(menu.confirmed(nil, filtering: true) == nil)
    let empty = DropdownChoices(rows, selection: 1, query: "missing")
    #expect(empty.next(from: nil, forward: true) == nil)
    #expect(empty.confirmed(rows[0], filtering: true) == nil)
    let disabled = DropdownChoices([rows[1]], selection: 2)
    #expect(disabled.next(from: nil, forward: false) == nil)
    #expect(disabled.confirmed(nil, filtering: true) == nil)
  }

  @Test func permissionsKeepTheProviderValuesAndAnUnknownSavedMode() {
    for provider in Provider.allCases {
      let modes = AgentRun.modes(provider)
      let standard = DropdownOption.permissions(for: provider, current: "")
      #expect(standard.map(\.id) == [""] + modes)
      for mode in modes {
        let rows = DropdownOption.permissions(for: provider, current: mode)
        #expect(rows == standard)
        if mode == "danger-full-access" || mode == "bypassPermissions" {
          #expect(rows.first { $0.id == mode }?.tone == .caution)
        }
      }
      let old = DropdownOption.permissions(for: provider, current: "old-mode")
      #expect(old.map(\.id) == [""] + modes + ["old-mode"])
    }
  }

  @Test func approvalActionsUseOriginalIndicesWithNoImplicitDefault() {
    var approval = Approval(
      botID: "bot", detail: "command", options: ["今回のみ許可", "後で", "後で"],
      action: .permission(key: "bot", nonce: "test", reply: { _ in }))
    let choices = DropdownChoices(approval.answerOptions, selection: nil)
    #expect(choices.rows.map(\.id) == [1, 2, nil, 0])
    #expect(choices.rows.map(\.title) == ["後で", "後で", "キャンセル", "今回のみ許可"])
    #expect(choices.confirmed(nil, filtering: false) == nil)
    #expect(choices.confirmed(nil, filtering: true) == nil)
    #expect(!choices.rows.contains(where: choices.isSelected))
    approval.options = ["今回のみ許可", "拒否"]
    #expect(approval.answerOptions.map(\.id) == [1, 0])
    approval.options = ["閉じる"]
    #expect(approval.answerOptions.map(\.id) == [0])
  }

  @Test func memoryActionsRespectContentAndBusyState() {
    let rows = MemoryAction.options(isItem: true, busy: false)
    #expect(rows.map(\.id) == [.edit, .copy, .editAll, .remove])
    #expect(rows.last?.tone == .destructive)
    let busy = MemoryAction.options(isItem: true, busy: true)
    #expect(busy.last?.enabled == false)
    #expect(MemoryAction.options(isItem: false, busy: false).map(\.id) == [.copy, .editAll])
  }
}
