import { t as translate } from '@renderer/lib/i18n'

/**
 * Host slash commands (batch F, D4): the commands Manta itself runs
 * for a bot chat — Orca's owned rows in its slash menu. `/side` is
 * listed so its absence is honest (it needs the conversation tree,
 * G10): invoking it says so instead of faking a side chat.
 */
/** Batch S (i18n): lazy like weekdayLabels — descriptions are UI copy. */
export function hostSlashCommands(): { name: string; description: string }[] {
  return [
    { name: 'plan', description: translate('プランモードのオン / オフ') },
    { name: 'clear', description: translate('会話をクリアする（履歴はアーカイブされます）') },
    { name: 'compact', description: translate('会話を要約してコンパクトにする') },
    { name: 'fork', description: translate('会話を分岐する') },
    { name: 'side', description: translate('サイド会話を開く（続きに書いた文が最初のメッセージになります）') },
    { name: 'help', description: translate('使えるコマンドを表示する') }
  ]
}

/**
 * Agent commands the slash picker offers as pass-through inserts,
 * per provider (Orca's curated catalogs, trimmed to the commands a
 * bot chat can honestly forward): picking one inserts it into the
 * draft; the agent itself runs it when the message is sent.
 * Antigravity's come from the live session instead (its advertised
 * available_commands_update, in the composer catalog).
 */
export const AGENT_SLASH_COMMANDS: Record<
  string,
  { name: string; description: string }[]
> = {
  'claude-code': [
    { name: 'init', description: 'Initialize a CLAUDE.md' },
    { name: 'review', description: 'Review the current changes' }
  ],
  codex: [
    { name: 'goal', description: 'Set or view the goal' },
    { name: 'review', description: 'Review the current changes' },
    { name: 'init', description: 'Create an AGENTS.md file' },
    { name: 'mcp', description: 'List configured MCP tools' },
    { name: 'diff', description: 'Show the working diff' },
    { name: 'status', description: 'Show session configuration and usage' }
  ],
  'opencode-go': [],
  antigravity: []
}

/** One row of the composer's slash picker. */
export interface SlashPickerItem {
  key: string
  /** The bare name the picker ranks on (no sigil). */
  name: string
  label: string
  description?: string
  section: string
  action: { kind: 'host'; name: string } | { kind: 'insert'; text: string }
}
