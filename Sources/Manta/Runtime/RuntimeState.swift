import Foundation

// CLI processes, callbacks, hidden directives and queued image bytes stay in the runtime.
struct LiveTurn: Codable {
  let bot: String
  let job, scheduled, goal, round, requestID: String?
  let assignment: SpecialistRun?
  let text, activity, request: String
  let children: [NativeChild]
  let steps: [ToolStep]
  let cancelled: Bool
  let steering: String?
  let choice: Choice?

  init(_ turn: Turn) {
    bot = turn.botID
    job = turn.jobID
    scheduled = turn.scheduled
    goal = turn.goalID
    round = turn.roundID
    requestID = turn.requestID
    assignment = turn.assignment
    text = turn.visibleOutput
    activity = turn.activity
    request = turn.request
    children = turn.children
    steps = turn.steps
    cancelled = turn.cancelled
    steering = turn.steering?.0
    choice = turn.choice
  }

  var turn: Turn {
    var value = Turn(botID: bot, jobID: job, scheduled: scheduled)
    value.goalID = goal
    value.roundID = round
    value.requestID = requestID
    value.assignment = assignment
    value.output = text
    value.activity = activity
    value.request = request
    value.children = children
    value.steps = steps
    value.cancelled = cancelled
    value.choice = choice
    if let steering {
      value.steering = (
        steering, OutgoingChat(text: "", images: [], reply: nil, choice: choice ?? Choice())
      )
    }
    return value
  }
}

struct LiveApproval: Codable {
  let id: UUID
  let bot: String
  let job, scheduled, work, key: String?
  let detail: String
  let options: [String]
  let proposal: Job?
  let handoff: Handoff?
  let delegation: Delegation?

  init(_ item: Approval) {
    id = item.id
    bot = item.botID
    job = item.jobID
    scheduled = item.scheduled
    work = item.workID
    key = item.turnKey
    detail = item.detail
    options = item.options
    proposal = item.proposal
    handoff = item.handoff
    delegation = item.delegation
  }

  var item: Approval {
    let action =
      proposal.map(Approval.Action.worker) ?? handoff.map(Approval.Action.handoff)
      ?? delegation.map(Approval.Action.delegate)
      ?? .permission(key: key ?? "", nonce: "", reply: { _ in })
    return Approval(
      id: id, botID: bot, jobID: job, detail: detail, options: options,
      scheduled: scheduled, workID: work, action: action)
  }
}

struct RuntimeState: Codable {
  let revision, generation: UUID
  let library: Library
  let turns: [String: LiveTurn]
  let pending: [LiveApproval]
  let queue: [String: [OutgoingChat]]
  let schedule: ScheduleState
  let scheduleError: String?
  let latest, messageIDs: [String: String]
  let metrics: [String: UsageTokens]
  let accounts: [String: AccountUsage]
  let usage: [String: [String: TurnUsage]]
  let cleanup: WorktreeCleanupActivity?
  let rows: [WorktreeCleanupRow]
  let problem: String?

  @MainActor init(_ store: Store) {
    revision = store.runtimeRevision
    generation = store.runtimeGeneration
    library = store.library
    turns = store.turns.mapValues(LiveTurn.init)
    pending = store.pending.map(LiveApproval.init)
    queue = store.outbox.mapValues { messages in
      messages.map {
        OutgoingChat(
          id: $0.id, queuedImageCount: $0.images.count, text: $0.text,
          images: [], reply: $0.reply, choice: $0.choice)
      }
    }
    schedule = store.scheduler.state
    scheduleError = store.scheduler.error
    latest = store.latest
    messageIDs = store.messageIDs
    metrics = store.chatMetrics
    accounts = store.usage.accounts
    usage = store.usage.turns
    cleanup = store.worktreeCleanupActivity
    rows = store.worktreeCleanupRows
    problem = store.error
  }
}

extension Store {
  func reflect(_ state: RuntimeState) {
    let initial = library.bots.isEmpty
    let restarted = !initial && runtimeGeneration != state.generation
    runtimeGeneration = state.generation
    let changed = state.messageIDs.keys.filter { messageIDs[$0] != state.messageIDs[$0] }
    runtimeRevision = state.revision
    messageIDs = state.messageIDs
    library = state.library
    turns = state.turns.mapValues(\.turn)
    pending = state.pending.map(\.item)
    outbox = state.queue
    scheduler.reflect(state.schedule, problem: state.scheduleError)
    latest.merge(state.latest) { _, new in new }
    chatMetrics = state.metrics
    usage.reflect(state.accounts, turns: state.usage)
    worktreeCleanupActivity = state.cleanup
    worktreeCleanupRows = state.rows
    if let problem = state.problem, problem != lastRuntimeError { error = problem }
    lastRuntimeError = state.problem
    if initial { navigate(.chat, push: false) }
    unread.formUnion(changed)
    if changed.contains(selected) || restarted {
      if sourceMessageID != nil {
        hasLater = true
      } else if let last = messages.last?.id {
        attempt { messages += try history(selected).messages(after: last, limit: 500) }
        if messages.last?.id != messageIDs[selected] { restoreRecent() }
      } else {
        restoreRecent()
      }
      markConversationRead()
    }
    if changed.contains(selected) || restarted || state.turns.isEmpty { refreshNotes() }
  }
}
