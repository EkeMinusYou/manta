# AGENTS.md — Manta

Manta is a bot host app for macOS: it runs resident bots, each fronting a coding
agent (Claude Code, Codex, …) with its own account, memory, and orchestration
settings. The requirements source of truth is `docs/DESIGN.md` — read it before
making design decisions.

## Working agreements (from the owner, 2026-12-06)

- Commit in appropriately sized commits and push directly to `main`. Keep
  going without asking for approval at each step.
- Verify with `npm run build` (includes typecheck). Do not run UI automation
  tests on the owner's machine.
- Development is benchmark-driven: `docs/BENCHMARK.md` lists the acceptance
  criteria derived from Orca Bot's behavior. Work the gaps in order, verify
  each item against the benchmark, and update its status in the same commit.
  The owner reviews milestones only — do not push detail decisions to them
  one by one.
- When unsure or stuck — a protocol shape, a CLI's behavior, an edge case —
  read Orca's implementation first (owner instruction, 2026-12-06). Orca is
  cloned at `~/src/github.com/stablyai/orca` on both the dev VM and the Mac.
  Its captured CLI fixtures and provider dialects are primary evidence;
  guessing is not. Verbatim reuse is allowed (Orca is MIT) — keep the MIT
  license notice and flag the reuse in the commit.

## Core invariants (do not break these)

- **Physical account separation.** Each bot gets a dedicated folder; the
  agent's config home is redirected per bot (`CLAUDE_CONFIG_DIR` for Claude
  Code, `CODEX_HOME` for Codex). Never introduce a global "active account"
  pointer — that is the Orca design flaw Manta exists to fix.
- **Bots don't work in projects directly.** A bot lives in its bot folder and
  delegates project work to workers. For Git repositories, workers always run
  in a fresh worktree; for plain folders, they run in place. Never `git init`
  a user's folder.
- **No relay.** No cloud relay (Orca Cloud equivalent), no external messaging
  intake. The only front door is the app's own chat UI.
- **No Full Disk Access by design.** Bot work stays inside bot folders and
  registered project folders.

## Layout

- `src/main` — Electron main process (daemon: bot sessions, workers, scheduler)
- `src/preload` — context bridge
- `src/renderer` — chat UI
- `docs/DESIGN.md` — requirements memo (Japanese)
