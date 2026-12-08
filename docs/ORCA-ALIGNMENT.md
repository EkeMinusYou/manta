# Orca Alignment

Manta's standing rule (AGENTS.md, owner instruction 2026-12-06): **match
Orca's behaviour and implementation shape unless there is a specific
reason, and write the reason down here / in DESIGN.md / in BENCHMARK.md.**
This page is the condensed record of the full-codebase alignment
inventory taken on 2026-12-06 (after the login-expiry incident, where
Manta read the same credential files as Orca but invented its own
semantics on top of them). The full ledger lives outside the repo
(`~/workspace/manta/alignment-ledger.md`, with per-area reports in
`~/workspace/manta/alignment-parts/`).

Inventory totals: **ALIGNED 40 · JUSTIFIED 31 · UNJUSTIFIED 46.**

## Recorded deviations (JUSTIFIED — the reasons)

These are the deliberate differences from Orca. Anything not listed here
or in DESIGN.md/BENCHMARK.md should be treated as aligned with Orca — or
as a bug.

- **Account registry is the filesystem; no global active-account
  pointer.** `~/.manta/accounts/<provider>/<name>/`, accounts are
  first-class folders, bots reference them. (DESIGN §2; the core
  physical-separation invariant — this is the Orca flaw Manta exists to
  fix.)
- **Accounts are created before login**: the record exists before its
  first sign-in, so a bot's reference is never dangling. On the
  creation path the app allocates the record's name itself (the
  2026-12-07 add-flow correction — Orca has no account-name form, and
  making the owner invent one was an unrecorded Manta addition);
  an explicit owner-chosen name remains possible in Settings and via
  an explicit `createBot` account. (BENCHMARK §3, §2 add-flow memo.)
- **agy account separation redirects `HOME`** per account instead of
  swapping one native login. (DESIGN §2, measured.) ⚠️ Provisional:
  whether agy prefers the macOS Keychain over the file store is still an
  open real-machine check; if it does, this separation does not hold.
- **agy login status** — formerly token-file presence only
  (provisional). Superseded by batch AB (BENCHMARK §27, 2026-12-07):
  the real-machine check disproved the file-only read (agy stores its
  credential in the account keychain and writes no token file), and
  the judgement is now token file OR the "antigravity" item's
  presence in the account keychain, with identity read from the
  keychain secret through Orca's codec — the same two-store shape as
  Orca's agy-credential-presence.ts. The batch X note's trigger
  (presence-only misjudging on the real machine) is what fired; the
  unreadable-store case degrades to the file signal rather than
  unknown, recorded in §27. No longer provisional.
- **PTY login apparatus — retired** (UI port build 2, 2026-12-06):
  the python3 stdlib PTY bridge justified here justified a mechanism
  that no longer exists. `agy acp --login` runs over pipes (measured
  on the real CLI), so the PTY bridge, xterm dependencies, and this
  deviation are all gone; agy login is a pipe-based child process
  like the other providers'. Kept in the list as the record of the
  decision's history.
- **Persistent always-allow is a per-bot `permissions.json`.** Orca has
  no persistent store (session scope only); BENCHMARK §2 requires
  grants to survive restarts, and writing them into Claude's settings
  would leak across bots sharing an account. The rule *matching*
  semantics are Manta's reconstruction and still need a real-CLI probe.
- **Codex ask-mode sandbox is `workspace-write`, not Orca's read-only
  chat Ask.** A Manta bot's home is its workspace: its own memory
  files (SOUL.md / MEMORY.md / memory/) must be writable without a
  prompt, or every memory update becomes an approval. The rest of
  Orca's ask policy is unchanged (`approvalPolicy: 'on-request'`,
  `approvalsReviewer: 'user'`), and escalation beyond the sandbox —
  the part that matters — asks through the app-server channel.
  (BENCHMARK §2, app-server implementation memo.) Batch E (2026-12-07)
  reaffirmed this for the four-mode model: ask and accept-edits (which
  falls back to ask on Codex) keep workspace-write for bots and
  workers alike.
- **The host chat permission default is `ask`, not Orca's
  `full-access`.** Orca's global default chat permission is
  full-access (`default-global-settings.ts`); a bot record's `own`
  choice in Manta resolves through the host chat default
  (`<MANTA_HOME>/settings.json`), whose factory value is `ask`.
  Manta's bots are unattended residents acting on the owner's
  machine, so the factory default fails closed; the owner can raise
  it in the settings 権限 group, and no Manta bot is `own` by
  inheritance accident — `own` is a deliberate record choice.
  (BENCHMARK §1, batch E memo.)
- **No automatic account switch on usage limit** (it presumes a global
  active pointer). Same-account auto-continue after the reset **is**
  implemented (stage 4; BENCHMARK §2 stage-4 memo) — Orca's
  usageLimitContinue translated to the queued-intent model; only the
  cross-account switch is not held. (BENCHMARK §2 G8.)
- **Conversation journal is a per-bot `conversation.jsonl`**, not
  SQLite; the folder-is-the-record shape applies to bot definitions too.
  (journal.ts header, BENCHMARK §1/§2.)
- **Git projects always get a fresh worker worktree** (`current`
  resolves to a worktree for repos). (DESIGN §7.)
- **Worker definitions are stored per bot** (agent/account/model/
  placement), not chosen per call. (DESIGN §7.)
- **Worker dispatches time out at 30 minutes** and are classified
  failures. (BENCHMARK §4.)
- **Bot deletion archives the folder to `trash/`**; accounts are never
  deleted with a bot. (Rename used to move the folder with rollback —
  that was a consequence of name == folder, removed by rebuild item 4:
  rename now rewrites the record in place, as Orca does.) (BENCHMARK §1.)
- **Event triggers and offline queueing are out of scope** (Orca Cloud
  premises; no-relay invariant). This reason does *not* cover local
  cron/RRULE or local catch-up — see the rebuild list. (DESIGN §8.)
- **No RPC contract layer in preload** — the only consumer is Manta's
  own renderer under one typecheck. Expires if the planned `manta` CLI
  becomes a second consumer. (DESIGN §4/§7, BENCHMARK §7.)
- **Packaging v1 is ad-hoc signed, no notarization, hardened runtime
  off** — the same posture as Orca's own non-release builds. Developer
  ID + notarization is a later, recorded step. Placeholder icon.
  (BENCHMARK §6.)
- **agy ACP dialect omissions** (child sessions, model families,
  compaction, …) are an intentional, itemised scope cut.
  (BENCHMARK §2.)

## Rebuild list (UNJUSTIFIED — no recorded reason; priority order)

Real-machine probes come first: several items below rest on unverified
assumptions about the real CLIs (Claude file-vs-Keychain storage,
agy Keychain precedence, `agy acp --login` over pipes,
`claude auth login --claudeai`, the Claude 2.1.335 control protocol).
Settle those before rebuilding.

1. ~~**Codex transport: `codex exec` one-shot → persistent app-server.**~~
   **Done 2026-12-06** (BENCHMARK §2, app-server implementation memo).
   The "Codex has no approval channel" premise was wrong — the
   app-server has approval requests, elicitation, and questions, all
   now routed through the shared approval/question plumbing; resume
   errors are discriminated by shape (no-rollout / archived / busy)
   instead of guessed; stop is `turn/interrupt`. The invented
   120-second wall-clock turn timeout is removed. Remaining: the
   real-machine round trip (the status stays 部分 until then, per
   the AGENTS.md rule). (The worker runner's `codex exec` surface
   named here was item 10's, and item 10 has since replaced it with
   the app-server — see below.)
2. ~~**Claude login status: add the macOS Keychain branch** Orca reads
   first (`Claude Code-credentials-<sha256(dir)[:8]>`), and delete
   Keychain items when an account is deleted. (M/S, after probes)~~
   **Done 2026-12-06** (stage 1A; BENCHMARK §2, stage-1A memo).
   `src/main/keychain.ts` ports Orca's naming, read order
   (Keychain first, file fallback), presence semantics
   (access or refresh token), and delete-on-account-removal;
   `getLoginStatus` is async throughout. Verified against a stubbed
   `security` CLI fixture (14/14). Remaining: the real-machine round
   trip with an actual Claude login — the Keychain branch cannot be
   fully proven until the owner creates one, so the status stays
   部分 until then.
3. ~~**Login completion must require the credential to have changed**,
   plus per-provider login deadlines and validated sign-in URLs; guard
   against two local accounts holding the same real identity. (S–M)~~
   **Done 2026-12-06** (stage 2, third piece; BENCHMARK §3,
   login-completion memo). Completion = signed in AND the credential
   bytes changed between the pre-spawn and end-of-flow snapshots
   (Orca's readLoginAuthSnapshot / loginAuthChanged, in auth.ts);
   an unreadable store falls back to presence (recorded adaptation —
   Manta has no folder rollback to protect). Per-provider deadlines
   (Claude 600 s / Codex 180 s / agy 300 s) end the flow and judge
   what it left. Sign-in URLs are published/opened only after
   Orca's per-provider validation (Codex marker + auth.openai.com,
   Claude's local-redirect shape, agy's Google OAuth shape);
   unvalidated URLs stay in the output text. A duplicate identity
   across two account records (Claude email+organizationUuid per
   isSameClaudeLogin; Codex providerAccountId/email per
   readCodexAuthIdentity; agy unreadable, so no judgement) is
   surfaced in the completion message rather than refused — the
   account records are the owner's folders (recorded adaptation).
   (Agy joined the judgement in the stage-3 remainder: its token
   file is a JSON credential, so `readIdentityFacts` now returns
   the Google `sub` as providerAccountId plus the verified email,
   judged by the Codex rule — see the BENCHMARK §3 identity memo.)
   Completion stamps `lastAuthenticatedAt`. Driver 28/28;
   regressions green. Remaining: the real-machine round trip
   (real CLI re-login, the Claude Keychain snapshot branch) — the
   status stays 部分 until then.
4. ~~**Give bots a stable UUID** separate from name and folder slug
   (Orca splits all three). Rename/delete/name rules/worktree orphans
   are all downstream of collapsing them. Do this before any CLI
   surface hard-codes name addressing. (L)~~
   **Done 2026-12-06** (stage 1B; BENCHMARK §1, stage-1B memo).
   bot.json carries `id` (UUID, generated at creation, migrated on
   first read for existing bots) and `folder` (allocated from the
   creation name, `-2`/`-3` suffixes as in Orca's makeBotsHome, never
   moved afterwards). `botDir(name)` resolves the current name to the
   folder, so journal/queue/session/schedules/permissions/dispatch
   paths keep working across a rename; rename rewrites the record and
   generated pointers in place. Top-level worktrees are keyed by bot
   UUID and dispatch records carry `botId` (their absolute paths keep
   pre-rename dispatches listable and discardable). Driver 32/32
   (create→rename→resolution of history/queue/schedules/worker defs,
   worktree survival + discard, legacy migration, name reuse).
   Remaining: the real-machine round trip — the owner's existing bot
   `test` migrating in place, and a rename against real data — so the
   status stays 部分 until then.
5. ~~**Persist the send queue** (Orca journals it). Queued messages
   currently vanish silently on restart. (M)~~
   **Done 2026-12-06** (stage 1A; BENCHMARK §2, stage-1A memo).
   The queue is journalled write-ahead to the bot folder's
   `queue.jsonl` with Orca's handover semantics (a submission with
   no handover row is still queued); hold state persists too, and
   restore + in-order resume happen on first touch (`bots:history`).
   Driver 16/16 (restart, crash, removal, dispose). Remaining: the
   real-machine restart round trip — status stays 部分 until then.
6. ~~**Harden the ACP peer** — line cap, request timeout, write queue,
   as in Orca's transport limits. (M)~~
   **Done 2026-12-06** (stage 1B; BENCHMARK §1, stage-1B memo).
   `src/main/acp.ts` now ports Orca's limits: 31 MiB line cap with
   prefix-classified settlement of oversized frames (-32600 refusal
   for server requests, per-call FrameTooLarge for known responses,
   connection close for unidentifiable responses), a serialized
   byte-capped write queue (2× the line cap), pending cap 128,
   incoming cap 128 (-32603 on overflow, duplicate ids ignored), and
   per-request deadlines. Call sites follow Orca's constants:
   handshake/open/option calls 30 s (Codex initialize 15 s), turn and
   prompt calls unbounded. Not ported: relay/drain machinery (the
   peer owns the child's stdio directly) and late-reply/abort-withdraw
   plumbing (a timed-out call rejects; a late reply drops as an
   unknown id). Driver 19/19 (oversized notification/response/request,
   stalled-call timeout surfacing as a classified failure, 50
   interleaved writes in order, pending cap). Remaining: a
   real-machine round trip against real agy / Codex app-server —
   status stays 部分 until then.
7. ~~**Journal integrity**: stop silently skipping invalid lines
   (distinguish a torn final line from mid-file corruption), and record
   tool inputs/outputs and approval decisions, not just summaries.
   (S–M)~~
   **Done 2026-12-06** (integrity half in stage 1A, recording half in
   stage 4; BENCHMARK §2 stage-1A + stage-4 memos). Integrity: a torn
   final line is dropped quietly; any other unreadable or
   foreign-shaped line is surfaced in place as a system marker and
   appends refuse (`JournalIntegrityError`), so history is never
   silently dropped or compounded; appends repair a torn tail first.
   Recording: tool lines now carry the call id plus the bounded
   input/output detail the live rows show, and approval/question
   decisions are journaled as system record lines with structured
   fields (`approvalTool`/`approvalDecision`/`questionOutcome`) —
   additive fields on existing roles, so old readers' integrity
   checks are untouched. The same silent-skip follow-ups named here
   are also closed: `schedules.ts` run history has the same contract
   (torn tail tolerated, corruption surfaced as one marker record,
   appends refuse with `ScheduleRunsIntegrityError`), and the
   workers' record reads (`readRecord`/`readInstance` in workers.ts)
   gained ok/missing/corrupt probes — corrupt dispatch and worker
   files list as failed markers instead of vanishing, and reads never
   rewrite them. (The ledger's "`bots.ts` readRecord" is the same
   pattern in workers.ts — bots.ts has no record reader of its own.)
   Drivers: stage1a journal 19/19, stage4 50/50 (recording round-trip
   + both follow-ups). Journal pagination: **decision recorded** —
   Manta does not cap the journal read (Orca caps at 1000 by
   recency); journals are per-bot append-only files the owner can
   inspect whole, and the read cost is linear in a file the owner's
   own usage produced. Revisit if a real journal passes ~10k lines.
   Remaining: the real-machine round trip only — status stays 部分
   until then.
8. **MEMORY.md host protections**: change history outside the home,
   source tagging, put-back of lines removed outside a forget action.
   (M; tidy-up later, L)
   **History/tagging/put-back done 2026-12-06** (stage 1B; BENCHMARK
   §1, stage-1B memo): `src/main/bot-memory.ts` ports Orca's fact
   model (one fact per line, fences excluded, anchored put-back,
   ` · from: ` provenance). The guard's baseline is the bot's
   persistent cross-turn record (batch AJ, BENCHMARK §34 — the
   per-turn snapshot this entry used to record is gone):
   SessionManager seeds the record from the file at delivery and
   applies the guard once at turn end against it: facts lost since
   the record are put back, new facts are tagged with the turn's
   source (a schedule's name; owner turns untagged), and both
   movements are recorded in
   `<MANTA_HOME>/memory-history/<bot UUID>.json` (90
   days, ≤1000 rows, authors chat/kept; removed with the bot).
   Driver 7/7. **Forget + undo done 2026-12-06** (stage-3
   remainder; BENCHMARK §1 + the stage-3 UI memo): the settings
   per-bot page gained 記憶 (current facts, each forgettable) and
   記憶の履歴 (history rows with 元に戻す) groups in Orca's memory
   surface shape. Forget removes the fact from the file and
   records an `owner` row (put-back no longer resurrects it);
   undo applies a row's inverse only while its added lines are
   untouched by later rows (superseded rows refuse), and is itself
   recorded as an `undo {of}` row — Orca's record-model semantics
   in `bot-memory-record.ts`, routed through the record itself
   since batch AJ: every change (turn ends, owner forget / edit /
   undo, upkeep) is one record step applied to file and record
   together, so a fact leaves only through the record and the
   guard cannot resurrect a retired fact whenever it was retired
   (the mid-turn forget gap of the snapshot model is closed;
   `SessionManager.noteOwnerMemoryChange` is deleted). Group turns,
   which previously went unguarded, reconcile at settle too.
   Driver-stage3ui 37/37 and driver-batchAJ 43/43 cover the round
   trips, the gap case, and a simulated restart.
   **Tidy-up**: landed in batch J as a settings-bearing per-bot job
   on the existing memory machinery (BENCHMARK §11) — the
   deterministic pass (merge repeats, archive >90-day dated
   facts) — and batch AH added Orca's agent-judgement half
   (replaced-marking, filing into topics; BENCHMARK §32). Both
   halves land through the record since batch AJ. An owner's direct
   edit between turns is reconciled against the record at the next
   turn end (a deletion the record never made is put back, as in
   Orca). Adaptations recorded in BENCHMARK: no secret-redaction
   of history rows (no redactor in Manta; the history never leaves
   the owner's data folder), and history rows carry no session id
   (writer identity lives in the record's writers map). Status
   stays 部分 until a real-machine
   round trip with a real CLI rewriting MEMORY.md in a live session.
9. ~~**Claude transport: hand-rolled print stream-json → Agent SDK**
   host, as Orca's structured sessions. Also validate transcript
   existence before resuming instead of guess-and-resend (both
   providers). (L / M)~~
   **Done 2026-12-06** (stage 2 SDK; BENCHMARK §2, SDK
   implementation memo). ClaudeSession is an SDK `query()` host
   behind the fakeable boundary in `src/main/claude-sdk.ts` (lazy
   ESM load, Orca's user-message queue ported, transcript-existence
   validation before `resume` — the guess-and-resend fallback now
   fires only on the provider's own "no conversation found" shape).
   Options follow Orca's launch resolution: account env
   (CLAUDE_CONFIG_DIR = the account folder), claude_code preset
   system prompt with the bot's instructions appended,
   `pathToClaudeCodeExecutable`, typed `permissionMode: 'default'`
   + canUseTool for ask, the `dangerously-skip-permissions`
   extra arg for full. Approvals and AskUserQuestion ride the
   existing plumbing as typed PermissionResults; stop is
   `Query.interrupt()`; failures still classify through
   failures.ts. The workers.ts Claude runner is the same SDK
   transport in one-shot form (custom `spawnClaudeCodeProcess`
   keeps the manager's tree-kill). Driver 54/54 against a scripted
   fake SDK; stage-1A/1B regressions and the ui-check capture
   suite pass. Dependency to add at ship time:
   `@anthropic-ai/claude-agent-sdk` ^0.3.330. Remaining: the
   real-machine round trip with Claude Code 2.1.335 and a logged-in
   Claude bot — the status stays 部分 until then. (The Codex half
   of "validate before resume" landed with rebuild item 1.)
10. ~~**Agent-callable worker dispatch** (`manta worker-start` in Orca's
    shape) with persistent, addressable workers and a Task layer.
    (L) Cap concurrent dispatches per bot meanwhile. (S)~~
    **Done 2026-12-06** (stage 2 workers; BENCHMARK §4, stage-2
    implementation memo). A WorkerInstance layer now sits over the
    dispatch (Task) records: `<botDir>/workers/<wk-id>.json` holds
    identity, the definition snapshot, the execution context cut once
    (workdir/branch/repoRoot), status, and the latest provider
    session handle; UI dispatch is a one-shot worker (the v1 card
    behaviour), CLI workers persist and take follow-up briefs in the
    same worktree with provider-session resume (Claude SDK `resume`
    validated by `claudeTranscriptExists`, Codex app-server
    `thread/resume` — the worker Codex runner left `exec` behind
    here, closing item 1's tail — agy ACP `session/load`). The
    agent-callable surface is `cli/manta.mjs` (stdlib only, shipped
    as extraResources) behind a generated `./manta` launcher in each
    bot home, RPCing the app over a Unix socket in MANTA_HOME
    (`src/main/orchestration-server.ts`) — Orca's CLI→runtime shape
    kept local per the no-relay invariant; one WorkerManager serves
    both front doors. Bot-dispatched completions wake the bot via
    SessionManager.send with a worker tag (journal
    `workerWakeId`/`workerWakeName`, schedule-tag shape; Orca's
    worker_done mail translated to the no-mail model, DESIGN.md
    §7). The per-bot concurrency cap (4 live tasks) landed with it.
    Driver 67/67 end-to-end (the CLI as a real subprocess against
    fake SDK / fake codex app-server / fake agy ACP), regressions
    green (stage1a 19/14/16, stage1b 19/7/32, stage2sdk 54,
    ui-check capture). One expectation in driver-stage1b-uuid moved
    with the model (the worktree leaf is the worker id now; the
    bot-UUID keying it verifies is unchanged). The driver also
    caught a real bug — interrupt-then-send ran on a stale instance
    copy and re-cut the worktree; fixed by re-reading the instance
    after an interrupt settle. Remaining: the real-machine round
    trip (a real bot dispatching real workers on the Mac) — the
    status stays 部分 until then.
11. **Scheduler**: ~~grace catch-up for missed runs (Orca's is local,
    not Cloud), cron/RRULE + `weekdays` + stored timezone~~, run-now.
    ~~Scheduled runs firing into the bot's main conversation (Orca
    defaults to a fresh conversation per run) needs multi-chat
    support.~~ (M / L)
    **Done parts 2026-12-06** (stage 2, third piece; BENCHMARK §5,
    scheduler-completion memo). Grace catch-up ports Orca's
    `run_once_within_grace` judgement (latest occurrence ≤ now,
    per-schedule `missedRunGraceMinutes` defaulting to 720, plus the
    2-minute late-start tolerance; the ≤3-minute schedule spread is
    not ported — single local host, recorded). Cron/RRULE +
    `weekdays` + stored timezone port Orca's scheduling modules
    into `schedule-occurrences.ts` (strict gate for new input,
    legacy-cadence reads for stored rows); preset kinds evaluate
    through the same RRULE engine, so zone-less legacy definitions
    fire at unchanged wall-clock times. Scheduled runs now execute
    in per-run conversation threads (journal.ts ConversationScope,
    `threads/<threadId>.jsonl` + `.session.json`;
    SessionManager.runScheduled), reachable from the settings run
    history; MEMORY facts keep the `schedule "<name>"` source;
    run settling moved from session-event inference (item 3.6's
    fragile path) to per-run callbacks. Drivers 30/30 + 17/17;
    regressions green (stage1a 19/14/16, stage1b 19/7/32,
    stage2sdk 54, stage2workers 67, ui-check capture).
    **Run-now / precheck / cancel-run done 2026-12-06** (stage 4;
    BENCHMARK §5 stage-4 memo). Run-now fires a schedule immediately
    without consuming its cadence (Orca's `automations run` shape);
    cancel-run stops the run's thread session and settles its record
    as 'cancelled' (the settle callback generalized from a boolean
    to a done/failed/cancelled outcome); both are settings-row
    actions behind new IPC (`schedules:runNow` / `schedules:cancelRun`).
    Precheck validates a definition before saving and reports its
    first firing (`schedules:precheck`). **Recorded name collision**:
    Orca's `--precheck` is a shell-command gate (exit 0 = proceed),
    not definition validation — Manta's precheck is the validation
    the ledger asked for, and Orca's shell gate stays unported as a
    separate feature (see the closing list). Driver-stage4 covers
    the round trips; stage2sched/threads expectations moved with the
    outcome signature. Remaining: the real-machine round trip (a
    resident Mac run across a restart) is unproven — the status
    stays 部分 until then.
12. **UI foundation**: design tokens (port the needed subset of Orca's
    `main.css`; Tailwind v4 + the shadcn primitives actually used),
    split the single-file `App.tsx` along Orca's seams, sidebar
    per-bot state + a cross-bot "needs you" surface, a real settings
    surface with SOUL/MEMORY viewers, the full-width transcript row
    model, focus-visible states, prompt submit-holds. BENCHMARK needs
    a UI section so this has acceptance criteria at all. (L, stageable)
    **Progress**: tokens/primitives, the settings shell, and the
    sidebar per-bot badges landed in the UI port (stages 1–2).
    **Cross-bot "needs you" done 2026-12-06** (stage-3 remainder;
    port-map adaptation A4(b), BENCHMARK §2 stage-3 memo): a
    Needs-you section fixed at the top of the selected bot's chat
    column lists every bot's pending approval / question / failure /
    sign-in need with Orca's BotPanelSection/BotNeedRow anatomy and
    needs-you-fold rules (approvals first, never folded, cap 5);
    clicking a row jumps to that bot and its pending card. Renderer
    only — approvals/questions/failures ride the existing session
    event stream and journal, no new IPC. The MEMORY half of the
    settings surface also landed with item 8's groups (facts +
    history). **Still open**: the `App.tsx` split, a SOUL viewer,
    the full-width transcript row model, focus-visible states,
    prompt submit-holds, and a BENCHMARK UI section. (Stage 4 added
    only the small surfaces its items needed — the approval feedback
    field, the schedule run-now/cancel/precheck controls, the
    auto-continue bubble tag — inside the existing anatomy; the
    structural remainder is unchanged and carried into the closing
    list below.)
13. ~~**Small bundle**: suppress the tool-wide always-allow fallback
    when the provider offered no suggestions; ExitPlanMode denial
    copy + deny feedback text; re-anchor failure regexes to Orca's
    forms and stop classifying raw stderr tails as auth failures;
    same-account auto-continue at usage-limit reset; purpose-seed
    section skeleton; drop the invented daily-memory file convention
    (Orca's dated memory artefact is the host-written item journal)
    and the leftover `workspace/` folder; `firstRun` for every new
    bot; honest worker ask-mode labelling (Codex sandbox-write is not
    "ask"); delete-vs-live-dispatch guard; ~~agy identity display from
    the parsed credential~~ (done 2026-12-06, stage-3 remainder — the
    token file is a JSON credential and Orca's codec reads it; see
    BENCHMARK §3); single source for the preload/renderer
    bridge types. (mostly S)~~
    **Done 2026-12-06** (stage 4; BENCHMARK §1/§2/§4/§5 stage-4
    memos). Item by item: the tool-wide always-allow fallback is no
    longer invented when a provider offered no suggestions (Claude,
    Codex MCP elicitation, agy aligned); deny copy is Orca's verbatim
    strings (`claudeDenyMessage`, incl. the ExitPlanMode keep-planning
    form) and the approval card carries an optional feedback field —
    delivered to the model only on Claude's PermissionResult channel,
    journaled everywhere (recorded constraint for Codex/agy wire
    shapes); failure regexes are re-anchored to whole lines per
    Orca's limit-line parser, the invented prose pattern is deleted,
    and `classifyCrash` no longer promotes a tail-only auth word to
    not_authenticated; same-account auto-continue is implemented on
    the persistent queue (intent rows survive restart; the owner's
    own send cancels; paused bots let it lapse — see the deviation
    entry above); the purpose seed carries Orca's proposalSoul
    skeleton (How I work fill-ins are the recorded adaptation for
    Manta's one-line purpose input); the invented model-written
    daily-memory convention is **dropped in favour of Orca's shape**
    (host-written accumulation = conversation.jsonl +
    schedule-runs.jsonl; existing daily files are the owner's data
    and stay); `workspace/` is no longer created or advertised
    (existing folders stay); `firstRun` is set for every new bot;
    worker ask labels now state the per-provider unattended reality,
    with approval routing into the chat panel carried into the
    closing list as an M item; delete guards refuse deleting a bot
    with live worker runs and an account with a login in flight, and
    `referencingBots` now also counts worker-definition accounts;
    the preload/renderer bridge types are single-sourced (renderer
    `types.ts` is type-only re-exports of preload/main; the web
    tsconfig's `composite` flag was dropped for it — builds never
    used project references). Driver-stage4 50/50; ui-check shots
    cover the new surfaces. Statuses stay 部分 until the
    real-machine round trips.

## After stage 4 — what remains open, and why

The rebuild list above is now closed except for the pieces listed
here. After batch L (2026-12-07), everything still open is one of
two kinds: **real-machine round trips** (the owner's smoke path
on the real Mac — verification, not code) and **owner
procedures**. Every other remainder has either landed or been
closed below as a recorded non-adoption with its reason.
Everything implemented remains 部分 until its real-machine
round trip on the owner's Mac (AGENTS.md rule) — that is the single
largest open item, and it is the owner's smoke path, not code:

- **Real-machine round trips** for every stage 1–4 item: the `test`
  bot's in-place UUID migration, a rename against real data, a real
  Claude login proving the Keychain branch, two real agy logins
  proving/disproving agy Keychain precedence (the physical-separation
  question), real agy identity display, a real in-app Codex ask-mode
  approval round trip, a resident schedule firing across a restart,
  MEMORY put-back with a real CLI, a real usage-limit stop →
  auto-continue on the real account, a real permission-mode change
  mid-conversation per provider, a real worker approval round trip,
  and the batch E notification click-through + dock badge on the
  real Mac (notifications are opt-in per bot; the badge is the
  always-on signal). Batch L adds: a real config mirror from the
  owner's real CLI homes (Codex `config.toml`, Claude settings,
  agy `GEMINI.md`) including the broken-source warning; a real CLI
  update run from the host settings page; keep-awake holding the
  real Mac awake during a real turn; a real project env + Keychain
  secret reaching a real worker's environment; a real agy API-key
  and ADC sign-in; a real quit-mid-task and quit-mid-run →
  relaunch → continuation for both workers and schedules; and a
  real finished worktree swept at launch. The same smoke pass
  covers focus-visible states on the ported primitives (no
  separate code item).
- ~~**MEMORY tidy-up (L)** — Orca's nightly bot-driven rewrite job has
  no home in Manta yet (no scheduler-of-bots surface for it).~~
  Landed in batch J (BENCHMARK §11): per-bot setting on the record,
  the deterministic pass on bot-memory.ts's machinery, driven by the
  scheduler's tick; agent-judgement parts stay unported (recorded).
- ~~**App.tsx split (L)**~~ — **closed as a recorded
  non-adoption (batch L).** The split is file layout, not
  behavior: no Orca behavior, surface, or state depends on it,
  and the benchmark is behavior parity. The renderer stays one
  file until renderer work resumes for a behavioral reason; the
  known seams are recorded in the batch F/G memos.
- ~~**SOUL viewer**~~ — **closed as a recorded non-adoption
  (batch L).** SOUL.md is the owner's own plain file in the bot
  folder, directly readable and editable; the inspectable-memory
  surfaces Orca owners actually use (facts, history, undo) are
  ported. A dedicated viewer adds a surface with no behavior
  behind it.
- ~~**U14: runtime validation at the IPC boundary**~~ —
  **closed as a recorded non-adoption (batch L).** Manta is a
  single-user local app whose renderer is first-party; every
  persisted record is normalized on read and on write in main
  (bots, accounts, schedules, workers, items), which is where
  malformed input would land. Full schema validation of
  first-party IPC payloads is accepted-risk, revisited if a
  second renderer or an external surface ever appears.
- ~~**Orca's shell `--precheck`**~~ — **closed as a recorded
  non-adoption (batch L).** Orca's is an ADE repo-shell
  environment check; Manta bots never open repo shells (workers
  run agent CLIs directly), so there is no surface for it to
  attach to. Manta's definition-validation precheck (item 11)
  is a different feature and stays.
- ~~**Worker approval routing (M)** — worker ask-mode still resolves
  unattended (now honestly labelled); routing a worker's approval
  into the bot's chat approval panel is unimplemented.~~
  **Done 2026-12-07** (batch E; BENCHMARK §4 batch E memo): worker
  approval/question requests route to the owner through the owning
  bot — needs-you entries, worker cards in the bot's chat, the
  question panel, and the notification service — and the worker
  waits for the answer, bounded by its own run (30-minute timeout /
  interrupt / run end settle parked prompts as dismissed). Stored
  always-allow rules of the owning bot answer first, as in the bot's
  own sessions. The `auto` boundary is Orca's: the provider's own
  reviewer decides and its denials are final, except Codex, where a
  request that still arrives is an auto-review denial the owner may
  approve for exactly one retry.
- **Batch F remainders (2026-12-07)** — the composer/chat-feel batch
  landed (IME wiring, per-bot drafts, prompt recall, status line +
  plan panel + background strip, model picker + attach, slash
  commands, queue steering, code highlighting, tool-run grouping;
  BENCHMARK §2 batch F memo). What stays open: (1) real-machine
  round trips for the new transport surface — a real Claude
  `/compact` and fork (resume + forkSession), a real Codex
  `turn/steer` and per-turn `collaborationMode`, a real agy plan
  mode advertisement and `models` report; (2) `/side` and `/btw`
  were honestly unimplemented at batch F — they needed the
  conversation tree (gap G10), and both the picker and the
  command said so instead of faking a side chat (landed since,
  in batch K below); (3) agy has no fork verb (ACP offers none
  that Orca uses either) — fork answers with a refusal notice;
  (4) drafts persist in renderer localStorage rather than Orca's
  IndexedDB + journal files (recorded deviation in the BENCHMARK
  batch F memo: the scoping rule is Orca's, the store is not).
- **Batch G remainders (2026-12-07)** — the presence/polish batch
  landed (first-run setup screen with install strip and gated
  kickoff, mascot/upload avatars + picture picker, sidebar row
  context menu / search / hover card / drag reorder / full badge
  set / purpose-first activity fallback, chat appearance settings,
  Japanese copy + toasts + skeletons + window/last-bot persistence;
  BENCHMARK §3 batch G memo). What stays open: (1) real-machine
  round trips — a real CLI installed through the strip, a real
  sign-in completing into the automatic kickoff, window-state
  restore across a real relaunch, a real uploaded picture end to
  end; (2) AI face generation (Orca's AvatarGenerateFace) is a
  recorded non-adoption — it rides on Orca's image generation
  service, which Manta has no equivalent of and no plan to grow
  one for avatar generation alone; (3) sidebar collapse-all is not
  applicable — Manta's sidebar is one flat bot list with no
  workspace sections for it to collapse (recorded non-adoption);
  (4) bots created before batch G keep the initial tile until the
  owner picks a picture — the deterministic mascot is assigned at
  creation only, matching Orca's initial fallback for pictureless
  bots; (5) the create dialog's "default agent" is the last-used
  agent (localStorage), not a settings-level default — Manta has
  no default-agent setting (recorded adaptation).
- **D1: Bot Items (2026-12-07, batch H)** — the docs sweep's D1
  finding landed: persistent per-bot work items following Orca's
  model (BENCHMARK §8 memo has the full adaptation list). Status
  部分： driver-batchH (77 checks) and capture-batchH (14 checks)
  pass on the VM; the real-machine round trip — a real bot's item
  created in the app, reassigned to another real bot, and the
  handoff arriving as a real turn — is still open, like every other
  batch's. Recorded adaptations: per-bot append-only `items.jsonl`
  store with the journal's integrity contract instead of Orca's
  per-profile SQLite (numbers are per-bot, not per-profile); wakes
  delivered as item-tagged messages in the target bot's own
  conversation instead of bot mail (the §7 "no bot mail" line is
  amended for items only — no relay, nothing leaves the machine);
  cross-bot reassignment copies the full event history into the
  target store under a fresh number; the question carries no
  `--option` quick replies; the close guard watches linked workers
  only (no PR cache); stale uses Orca's default 5 days with no
  per-bot setting; the unseen-first ordering is unported (no owner
  seen-mark); the CLI spells the commands `orchestration item-*`
  in Manta's existing CLI shape.
- **D2 / F10 / D3: bot-initiated creation flows (2026-12-07,
  batch I)** — the docs sweep's remaining creation findings
  landed together: bot-managed automations (D2, BENCHMARK §5
  memo), bot-proposes-a-bot (F10, BENCHMARK §9), and import a
  bot (D3, BENCHMARK §10). Status 部分 for all three:
  driver-batchI (76 checks) and capture-batchI (17 checks) pass
  on the VM; the real-machine round trips — a real bot setting
  up its own automation from a chat request, proposing a bot
  the owner then creates, and importing a real other-app bot —
  are still open. Recorded adaptations: automations carry an
  `origin` ('owner' | 'bot' | 'import', absent = owner) that
  records creation and survives later edits, shown as a mark in
  the settings and panel schedule rows; the CLI's single-
  schedule operations ride the same `setBotSchedules` path the
  settings UI uses (one code path, two front doors); one-time
  bot timers are the CLI's `--in <minutes>` computing an `at`
  once-trigger; proposals live in `MANTA_HOME/
  bot-proposals.json` and only the owner's Create press runs
  the existing createBot path (a null-account proposal then
  enters the streamlined login flow); import discovery, the
  guarded read, and the plan/done card shapes are a sync port
  of Orca's bot-import modules, with one recorded adaptation —
  Orca's redactString cross-check is unported because Manta has
  no log redactor, so redaction is line-shape rules only.
  Found-and-fixed along the way: the whole-list schedule
  re-save threw `A one-shot schedule must be set in the future`
  once any fired one-shot existed; a trigger byte-identical to
  the stored one now skips the creation-time gates.
- **G10 / G15 / G11 / F2: conversation structure and
  orchestration depth (2026-12-07, batch K)** — the gap audit's
  structural remainder landed together (BENCHMARK §12): the
  per-bot conversation tree (chats registry + thread-scoped
  interactive sessions, Chats panel tab, /side + /btw), local
  group chats (Orca BotGroupChat's reply-mode union, sequential
  member rounds, per-member group thread scopes), the host MCP
  registry with per-bot opt-in and live-session revocation plus
  the Tools/Skills bot surfaces, and orchestration depth
  (nested workers to a host-set cap, default 4; decision gates
  with Orca's first-answer-wins rule; coordinator-approve as a
  host opt-in, default off; retry-of / release / keep-open
  lifecycle verbs). Status 部分 for all four: driver-batchK
  (69 checks) and the capture suite (run.sh shots 47–51) pass
  on the VM; the real-machine round trips — a real side chat, a
  real two-bot group, a real MCP server launch and revocation —
  are still open. Recorded deviations/adaptations: (1) a side
  chat starts a fresh session instead of forking the parent
  conversation's context (Orca forks; Manta's session substrate
  cannot fork a live session) — RESOLVED by batch AG (AE #5):
  the premise had expired (the substrate already forked for
  /fork), and a side chat now starts as a fork of the home
  conversation like Orca's; (2) a bot's own MCP/skills
  changes drop its live conversation sessions immediately
  (refreshSessions), where Orca's chat picks changes up on its
  next turn — revocation here is deliberately the stronger
  reading, since a running process must not keep a revoked
  server; (3) account-folder skills are listed but never moved
  (they are the account's own; a per-bot disabledSkills record
  hides them for that bot instead); bot-folder skills disable
  by moving to a `.disabled/` subfolder of the scanned root;
  (4) worker dispatch cards live in the home transcript even
  when dispatched from a side chat (dispatch state is per-bot);
  the side transcript shows a marker line; (5)
  `bots:setDisabledSkills` returns the bot summary like the
  other `bots:set*` handlers. Found-and-fixed along the way:
  group replies settled empty (the journal's turn-end flush
  consumed the turn text before the group settle read it; the
  group emit wrapper now captures it first), and the CLI's
  start receipt crashed on a gate-held start (no task exists
  until the gate resolves; the receipt now prints the gate).
- **F3 / F4 / F5 / F8 / F9 + D7 extension + worktree
  auto-clean (2026-12-07, batch L)** — the docs sweep's host-
  integration findings and the last docs-only remainder landed
  together (BENCHMARK §13): per-provider config mirroring from
  the owner's real CLI homes with a broken-source health warning
  (`config-mirror.ts`); agent-CLI update management with agy's
  self-updater suppressed in every Manta-started session
  (`cli-updates.ts`, `AGY_CLI_DISABLE_AUTO_UPDATE` in the agy
  account env); keep-awake on Orca's three modes
  (`keep-awake.ts`, host settings page); project env + macOS
  Keychain secrets injected into worker runs via process env
  only (`project-env.ts`); agy API-key and Agent Platform (ADC)
  sign-in beside Google (`agy-auth.ts`); restart continuation
  for in-flight worker tasks and schedule runs
  (`resumeInterruptedWork`, scheduler settle-on-boot re-fire —
  claim/guard written before firing, interrupted-then-continued
  records, never a silent drop); and finished-worktree
  auto-clean judged at launch (`sweepFinishedWorktrees`).
  Status 部分 for all of it: driver-batchL (95 checks) passes on
  the VM and the full regression is green; every real-machine
  round trip is in the first bullet above. Recorded deviations:
  (1) `.claude.json` / `.credentials.json` are never mirrored —
  credentials and login identity stay the account's own
  (physical separation narrows Orca's profile copy);
  (2) AWS Secrets Manager and 1Password secret sources are not
  implemented — Manta has no host integration with either and
  the owner's use is Keychain-only; the declaration →
  resolve-at-launch → env-only shape matches Orca's, so a source
  can be added at the resolver seam; (3) Orca's agy
  'oauth-business' is not a separate path — the browser flow is
  identical to personal Google sign-in and the difference rides
  in the settings projection; (4) auto-clean is judged at launch,
  not at settle — a just-closed worker can still be reopened
  onto its workspace (keep-open / follow-up / retry-of, batch
  K), which is Orca's retained hold in Manta's shape; (5) the
  branch is always kept by auto-clean — branch deletion stays
  with the owner's explicit discard; (6) continuation briefs
  skip decision-gate checks (the original task already passed
  its gates; re-gating a restart continuation would strand it).
  Found-and-fixed along the way: the schedule run-history reader
  whitelisted fields and silently dropped the new
  `restartContinuation` mark (reader now carries it).
- ~~**Tray (menu-bar) surface**~~ — **closed as a recorded
  non-adoption (batch L).** Batch E ported Orca's notification
  model and dock unread badge; Orca's system tray / macOS
  menu-bar host is ADE-scale window/tray lifecycle chrome, not
  bot behaviour, and the dock badge is the always-on quiet
  signal. Revisit only if the owner asks for a menu-bar
  surface.
- **Batch M remainders — scoped model/effort surfaces (2026-12-07,
  batch N)** — batch M's report named two remainders, deferred only
  for size: (1) side-chat and group-chat composers had no
  model/effort chips (the catalog IPC was main-conversation
  scoped); (2) the creation dialog had no effort picker. Both
  landed in batch N (BENCHMARK §15). The catalog/selection IPC now
  takes an optional `{chatId | groupId}` scope; side-chat choices
  persist on the chats.json record and are honored at session
  creation; group choices are per-(bot, group) live state, and the
  group composer's chips show only while exactly one member would
  answer — Orca's rule from `use-bot-group-composer-room.tsx`
  ("Model and permission controls belong to one bot, so they show
  only while exactly one would answer"), with the audience computed
  by Manta's own responder rule (draft `@name` mentions, then reply
  mode) so the chips never promise a different audience than the
  send delivers. Scoped turns get the same unknown-model fallback;
  a group member's fallback notice is forwarded into the room's
  shared journal as an attributed system line. The creation
  dialog's effort picker is fed by the same live resolution
  (selected model's efforts, else the default row's, else the
  provider ladder) and persists into `BotDefinition.effort`; agy
  shows no picker pre-session — its ladder exists only as an ACP
  session advertisement (batch M's no-fake-control rule). Status
  部分 like every batch: real-machine round trips (a real side
  chat, group room, and creation against the owner's accounts)
  remain open. Found-and-fixed along the way: the Codex session
  flushed its queued unknown-model notice before `turnModel()`
  ran, so a conversation-choice drop announced itself only on the
  next turn (record-model drops land at the thread open and were
  unaffected — which is why batch M's tests passed); the flush now
  also runs after `turnModel()`.
- **Developer ID signing / notarization** — an owner procedure
  (certificate), not code; v1 stays ad-hoc signed, matching Orca's
  non-release posture (recorded deviation).

## Known BENCHMARK misattributions (found by this inventory)

- The daily-memory convention (`memory/YYYY-MM-DD.md`) is presented
  as Orca-derived; Orca's dated memory file is the host-written
  `memory/journal/YYYY-MM.md` item journal, which the model never
  writes.
  **Resolved 2026-12-06** (stage 4): the convention is dropped, not
  re-attributed — Manta no longer creates or advertises a
  model-written daily file; host-side accumulation is
  conversation.jsonl + schedule-runs.jsonl. See item 13.
- "No catch-up" for missed schedule runs is justified by Orca Cloud's
  offline queueing, but Orca's grace catch-up
  (`run_once_within_grace`) is local host behaviour. The same
  conflation appears in the cron/RRULE exclusion.
  **Resolved 2026-12-06** (stage 2, third piece): the grace catch-up
  is implemented as local behaviour and cron/RRULE support landed;
  the BENCHMARK §5 memos now attribute both correctly.
