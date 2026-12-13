# Manta

A bot host app for macOS. Manta runs resident bots, each fronting a coding
agent (Claude Code, Codex, …) with its own account, memory, permission mode,
and orchestration settings.

Manta takes the bot concept from [Orca](https://github.com/stablyai/orca) and
rebuilds it as a standalone, bot-only app:

- **Physical account separation** — every bot gets a dedicated folder, and the
  agent's config home is redirected per bot (`CLAUDE_CONFIG_DIR` /
  `CODEX_HOME`). There is no global "active account" to leak across bots.
- **Host-side orchestration** — bots stay in their bot folders and delegate
  project work to workers, which can run on a different agent and account.
  Repository work always happens in a fresh git worktree.
- **Scheduled execution** — bots wake on time or local events and run routine
  work; humans handle exceptions and judgment calls.
- **No relay** — no cloud middleman and no external messaging intake. The only
  front door is the app's own chat UI.

Requirements and design decisions: [docs/DESIGN.md](docs/DESIGN.md)

## Status

Early development. The app skeleton builds and launches; bot runtime is being
implemented.

## Development

```sh
pnpm --version   # use 12.29.0 as pinned in package.json
pnpm install --frozen-lockfile
pnpm run dev     # launch in development
pnpm run build   # typecheck + build
```

Run the install from a terminal. Worktrees using the same pnpm store
reuse downloads and can share file data through APFS clones. Package
links stay inside each worktree. Manta's sandboxed Setup currently
blocks pnpm 12.29.0's per-user store lock even with a custom TMPDIR.
See [the verification notes](docs/BENCHMARK.md#123-pnpm-12290-120).
