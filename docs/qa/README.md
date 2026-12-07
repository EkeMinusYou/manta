# QA surface loop — 穴探しの仕組み (batch P)

The logic drivers prove behavior. They cannot see **surface** holes —
the class of problem the owner kept finding by hand: a bare 「について」
settings label, a fixed sidebar width, a stale model catalog, a cramped
editor, English copy leftovers, raw ids rendered in chips. This folder is
the machinery that finds that class mechanically, so the owner stops
being the QA department.

## Run it

```sh
node tools/qa/run-all.mjs
```

One command runs all three layers and writes a dated hole list,
`docs/qa/holes-YYYY-MM-DD.md`, with every hole classified:

| class | meaning |
|---|---|
| `small-fix` | copy / label / size class. **Fixed in the next batch without asking the owner.** |
| `needs-batch` | a real behavior or structure gap; becomes a named batch. |
| `real-machine-only` | cannot be proven in the fixture environment; goes on the real-machine round-trip list. |

## The three layers

1. **Static surface rules** — `tools/qa/surface-rules.mjs` scans the
   renderer source:
   - R1 user-facing copy outside the batch S string catalog
     (hardcoded literals in attributes, JSX text, label arguments, and
     any Japanese-bearing renderer literal that is not a catalog key)
     outside `tools/qa/allowlist.json`;
   - R2 bare/ambiguous nav labels and section titles (the 「について」
     denylist class);
   - R3 `<SettingsSection>`/`<SettingsGroup>` without a description;
   - R4 icon-only buttons with no aria-label/title/text;
   - R5 raw ids rendered in JSX text (label lookups that fall back to a
     raw `modelChoice`/`effortChoice`, `${….model}` interpolations);
   - R6 primary layout surfaces (sidebar, bot panel) hard-coded to a
     fixed width with no resize/persistence mechanism;
   - R7 main-process copy outside the catalog (`message:`/`notice:`/
     `text:` literals in either language, and any Japanese-bearing
     main literal that is not a `t('…')` key);
   - R8 catalog integrity: every `t('…')`/`translate('…')` key used in
     src exists in both languages of `src/shared/locale-data.ts`, and
     the ja/en key sets are identical.
   
   Every finding is either a hole in the dated list or an allowlist
   entry **with a written reason** in `tools/qa/allowlist.json` —
   clean-or-explain. `node tools/qa/surface-rules.mjs --self-test`
   proves every rule fires on the seeded fixture
   `tools/qa/fixtures/known-bad.tsx` (excluded from real scans).

2. **Journey walk-throughs** — `tools/qa/journeys.mjs` drives the built
   app (ui-check snapshot, fixture home copy) through six first-time-user
   journeys: (a) create a bot and reach a sendable chat, (b) change
   model + effort, (c) edit a memory fact, (d) create a schedule,
   (e) dispatch a worker, (f) find where to re-login. Every step asserts
   the control exists, carries a Japanese accessible label, and produces
   a visible state change; failures are logged as holes with journey +
   step + capture names (screenshots in `docs/qa/shots/`).
   Requires the ui-check snapshot to be built (`sh
   ~/workspace/manta/ui-check/run.sh` refreshes it). The dispatch
   journey runs last: it starts live agent processes that cannot finish
   in fixtures, so it asserts *visible feedback*, not completion.

3. **Paired comparison vs Orca** — `tools/qa/compare-orca.mjs` writes
   `orca-compare.md` (a fact checklist extracted from the Orca clone's
   source — Orca is never launched) and `contact-sheet.html` (Manta
   captures beside the closest genuine Orca visual; where the clone
   holds no real screenshot of a surface, the sheet says so instead of
   fabricating one). Facts marked `differs-by-design` or `manta-extra`
   are informational, not holes.

## The loop (standing workflow)

- **After every batch**, run `node tools/qa/run-all.mjs` and read the
  new hole list before calling the batch done.
- **small-fix holes are fixed in the next batch without asking the
  owner** — copy, labels, and sizes are not owner decisions.
- needs-batch holes get named and scheduled like any other gap;
  real-machine-only holes join the real-machine round-trip list in
  `docs/ORCA-ALIGNMENT.md`.
- **The owner's only QA job is throwing screenshots**: when something
  looks off in real use, a screenshot (no diagnosis) is enough — it
  becomes a journey step or a static rule here, so the same class is
  never found by hand twice.

## Closure log

- **2026-12-07 list → closed by batch Q.** The first list (12
  small-fix, 2 needs-batch, 1 real-machine-only) was fixed in full:
  the 「対応待ち」 rename, descriptions for the six SettingsGroups,
  resolved model labels at the four raw-id sites, and the resizable
  right Bot panel (the needs-batch hole). The re-run the same day
  reads small-fix 0 / needs-batch 0 / real-machine-only 1 — the
  remaining entry is journey e's dispatch feedback, which stays on
  the real-machine round-trip list by design. Recorded in
  `docs/BENCHMARK.md` §17. From the ship step on, the loop is also
  wired as `npm run qa:surface`.

## Files

- `tools/qa/surface-rules.mjs` — layer 1 (+ `--self-test`, `--json`)
- `tools/qa/allowlist.json` — explained findings, each with a reason
- `tools/qa/fixtures/known-bad.tsx` — seeded violations for the self-test
- `tools/qa/journeys.mjs` — layer 2 (results: `tools/qa/journeys-results.json`)
- `tools/qa/compare-orca.mjs` — layer 3 (results: `tools/qa/compare-results.json`)
- `tools/qa/run-all.mjs` — the loop above
- `docs/qa/holes-*.md` — dated hole lists (this folder)
- `docs/qa/orca-compare.md`, `docs/qa/contact-sheet.html` — layer 3 output
- `docs/qa/shots/` — journey step captures
