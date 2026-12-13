import { truncateGraphemes } from '@shared/text-truncate'
import { t as translate } from '@renderer/lib/i18n'
import type { BotImportSource } from '@renderer/types'

export interface BotTemplateSeed {
  id: string
  name: string
  line: string
  purpose: string
  mascot: string
  schedule: { name: string; expression: string; prompt: string }
}

/**
 * Batch S (i18n): lazy — the template's schedule name is UI copy that
 * lands as a stored automation name at apply time, so it is translated
 * in the locale active when the owner applies the template.
 */
export function botTemplates(): BotTemplateSeed[] {
  return [
  {
    id: 'unreviewed-work',
    name: 'Unreviewed agent work',
    line: 'A daily list of finished agent work nobody has looked at yet.',
    purpose:
      'Lists worker dispatches whose agent finished with changes you haven’t reviewed yet. Manta already tells you when an agent is waiting on you; this covers what’s done.',
    mascot: 'mascot:K2',
    schedule: {
      name: translate('平日9時の未レビュー一覧'),
      expression: '0 9 * * 1-5',
      prompt:
        'List my owner’s worker dispatches and worktrees whose agent finished with changes that have no review yet, with the size of each diff and when it finished. Use `manta orchestration worker-list` to see the dispatches. Judge plain-folder work by activity only.'
    }
  }
  ]
}

export const BOT_IMPORT_APP_LABELS: Record<BotImportSource['app'], string> = {
  openclaw: 'OpenClaw',
  hermes: 'Hermes',
  openbot: 'OpenBot'
}

/**
 * A Manta bot-name suggestion from an imported bot's display name.
 * Display names are free-form (batch V), so the suggestion is the
 * name itself — trimmed and capped at the name length limit
 * (MAX_NAME_LENGTH in main/accounts.ts) — not a slugified shadow of
 * it. The folder slug is derived in main at creation.
 */
export function botNameSuggestion(value: string): string {
  const name = truncateGraphemes(value.trim(), 64)
  return name || 'imported-bot'
}
