// SELF-TEST FIXTURE for tools/qa/surface-rules.mjs — NOT app code.
//
// Every rule (R1–R8) has at least one seeded violation in this file
// (R7's seed lives in known-bad-main.ts, R8's catalog seed is written
// by the self-test itself).
// `node tools/qa/surface-rules.mjs --self-test` scans this file (inside a
// synthetic tree) and asserts each rule fires. The real scan excludes
// tools/qa/ entirely, so none of these lines can leak into the real
// findings. Do not import this file from anywhere.

export function KnownBad(): React.JSX.Element {
  const bot = { modelChoice: 'gpt-seeded-raw-id', sidebarWidthUnused: 0 }
  // R6 seed: a stateful sidebar width with no resize handle anywhere in
  // the (synthetic) tree, plus a fixed-width bot panel.
  const [sidebarWidth] = useState(260)
  return (
    <div>
      {/* R1 seed: English placeholder copy */}
      <input placeholder="Search conversations" />
      {/* R2 seed: bare nav label (the 2026-12-07 「について」 bug class) */}
      {settingsNavItem('about', <Info className="size-4 shrink-0" />, 'について')}
      {/* R3 seed: a settings section with no description */}
      <SettingsSection title="テスト節">
        <p>本文</p>
      </SettingsSection>
      {/* R4 seed: icon-only button with no aria-label / title / text */}
      <Button size="icon-sm">
        <Trash2 className="size-4" />
      </Button>
      {/* R5 seed: label lookup falls back to the raw model id */}
      <span className="model-chip">
        {models.find((m) => m.id === bot.modelChoice)?.label ?? bot.modelChoice}
      </span>
      {/* R6 seed: fixed-width bot panel, no resize mechanism in tree */}
      <aside className="bot-panel flex w-80 shrink-0 flex-col" style={{ width: sidebarWidth }}>
        パネル
      </aside>
      {/* R8 seed: a catalog key that exists in neither language */}
      <span>{translate('このキーはカタログにない')}</span>
    </div>
  )
}
