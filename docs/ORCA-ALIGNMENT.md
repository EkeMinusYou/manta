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
- **Accounts are created before login** so bot creation can require an
  explicit account choice. (BENCHMARK §3.)
- **agy account separation redirects `HOME`** per account instead of
  swapping one native login. (DESIGN §2, measured.) ⚠️ Provisional:
  whether agy prefers the macOS Keychain over the file store is still an
  open real-machine check; if it does, this separation does not hold.
- **agy login status is token-file presence only** (provisional, same
  open check as above). (DESIGN §2, BENCHMARK §3.)
- **PTY is a python3 stdlib bridge, not node-pty.** No Electron
  native-rebuild pipeline yet; revisit when the packaging foundation
  firms up. (DESIGN §2, BENCHMARK §3/§6.) Note: this justifies the
  *mechanism*, not the need for a PTY login — see the rebuild list.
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
  (BENCHMARK §2, app-server implementation memo.)
- **No automatic account switch on usage limit** (it presumes a global
  active pointer). Detection + guidance only. (BENCHMARK §2 G8.)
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
7. **Journal integrity**: stop silently skipping invalid lines
   (distinguish a torn final line from mid-file corruption), and record
   tool inputs/outputs and approval decisions, not just summaries.
   (S–M)
   **Integrity half done 2026-12-06** (stage 1A; BENCHMARK §2,
   stage-1A memo): a torn final line is dropped quietly; any other
   unreadable or foreign-shaped line is surfaced in place as a system
   marker and appends refuse (`JournalIntegrityError`), so history is
   never silently dropped or compounded. Appends also repair a torn
   tail instead of gluing onto it. Driver 19/19. **Still open**: the
   recording half — tool inputs/outputs and approval decisions in the
   journal. Follow-ups with the same skip pattern outside this item's
   scope: `schedules.ts` run history and `bots.ts` `readRecord`.
8. **MEMORY.md host protections**: change history outside the home,
   source tagging, put-back of lines removed outside a forget action.
   (M; tidy-up later, L)
   **History/tagging/put-back done 2026-12-06** (stage 1B; BENCHMARK
   §1, stage-1B memo): `src/main/bot-memory.ts` ports Orca's fact
   model (one fact per line, fences excluded, anchored put-back,
   ` · from: ` provenance). SessionManager snapshots MEMORY.md at
   delivery and applies the guard once at turn end: facts lost during
   the turn are put back, new facts are tagged with the turn's source
   (a schedule's name; owner turns untagged), and both movements are
   recorded in `<MANTA_HOME>/memory-history/<bot UUID>.json` (90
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
   in `bot-memory-record.ts`. Owner actions during a live turn are
   also applied to that turn's snapshot
   (`SessionManager.noteOwnerMemoryChange`), so the guard does not
   overwrite them; the scheduled-thread snapshot is a closure local
   and stays unadjusted (part of the recorded per-turn-snapshot
   adaptation). Driver-stage3ui 37/37 covers the round trips.
   **Still open**: tidy-up (L) — Orca's nightly bot-driven rewrite
   job has no home in Manta yet. An owner's direct edit between
   turns still becomes the next turn's baseline.
   Adaptations recorded in BENCHMARK: per-turn snapshot instead of
   Orca's persistent cross-turn record, and no secret-redaction of
   history rows (no redactor in Manta; the history never leaves the
   owner's data folder). Status stays 部分 until a real-machine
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
    **Remaining**: run-now / precheck / cancel-run (part C item
    3.10) are still unimplemented, and the real-machine round trip
    (a resident Mac run across a restart) is unproven — the status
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
    prompt submit-holds, and a BENCHMARK UI section.
13. **Small bundle**: suppress the tool-wide always-allow fallback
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
    bridge types. (mostly S)

## Known BENCHMARK misattributions (found by this inventory)

- The daily-memory convention (`memory/YYYY-MM-DD.md`) is presented
  as Orca-derived; Orca's dated memory file is the host-written
  `memory/journal/YYYY-MM.md` item journal, which the model never
  writes.
- "No catch-up" for missed schedule runs is justified by Orca Cloud's
  offline queueing, but Orca's grace catch-up
  (`run_once_within_grace`) is local host behaviour. The same
  conflation appears in the cron/RRULE exclusion.
  **Resolved 2026-12-06** (stage 2, third piece): the grace catch-up
  is implemented as local behaviour and cron/RRULE support landed;
  the BENCHMARK §5 memos now attribute both correctly.
