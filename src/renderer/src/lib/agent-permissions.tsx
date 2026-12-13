import { FilePenLine, Hand, ShieldAlert, ShieldCheck } from 'lucide-react'
import { resolveBotDefaultPermission } from '@shared/bot-permission-default'
import { t as translate } from '@renderer/lib/i18n'
import type { AgentKind, BotSummary, PermissionChoice, PermissionMode } from '@renderer/types'

export function agentLabel(kind: AgentKind): string {
  switch (kind) {
    case 'claude-code':
      return 'Claude Code'
    case 'codex':
      return 'Codex'
    case 'opencode-go':
      return 'OpenCode Go'
    case 'antigravity':
      return 'Antigravity'
  }
}

/** The agent CLIs, in picker order. */
export const AGENT_KINDS: AgentKind[] = ['claude-code', 'codex', 'antigravity', 'opencode-go']

/**
 * The permission model (main's permission-modes.ts, Orca's four
 * modes): picker order runs from least to most access. Codex offers
 * no accept-edits — a saved accept-edits falls back to ask there.
 */
export const PERMISSION_MODES: PermissionMode[] = ['ask', 'accept-edits', 'auto', 'full-access']

export function supportedPermissionModes(agent: AgentKind): PermissionMode[] {
  if (agent === 'opencode-go') return ['ask', 'workspace', 'full-access']
  return agent === 'codex'
    ? PERMISSION_MODES.filter((mode) => mode !== 'accept-edits')
    : PERMISSION_MODES
}

/** Orca's mode labels (native-chat-permission-mode-labels.ts). */
export const PERMISSION_MODE_LABELS: Record<PermissionMode, string> = {
  ask: 'Ask for approval',
  'accept-edits': 'Accept edits',
  auto: 'Approve for me',
  workspace: 'Workspace access',
  'full-access': 'Full access'
}

export function goFullWarning(): string {
  return translate('OpenCode のツールを確認なしで許可します。機密情報の読み取り、作業先外の変更、シェルでの削除や外部通信も可能です。Manta の承認は別です。')
}

export function goWorkerOptions() {
  return supportedPermissionModes('opencode-go').map(value => ({ value, label: PERMISSION_MODE_LABELS[value] }))
}

export function goWorkerPermission(value: string) {
  return {
    permissionMode: value === 'workspace' ? 'workspace' as const : value === 'full-access' ? 'full-access' as const : 'ask' as const,
    ...(value === 'workspace' ? { goWorkspaceAccess: true } : {}),
    ...(value === 'full-access' ? { goFullAccess: true } : {})
  }
}

/** One-line explanations under the labels, in the pickers and settings rows. */
export function permissionModeDescriptions(): Record<PermissionMode, string> {
  return {
    ask: translate('編集やコマンドの前に確認します'),
    'accept-edits': translate('ファイル編集は自動で許可し、それ以外は確認します'),
    auto: translate('承認リクエストをエージェント側のレビューで自動判断します'),
    workspace: translate('作業先内の読み取り・編集・シェルは確認不要です。機密ファイルと外部通信を制限します。隔離できない場合は実行を停止します。'),
    'full-access': translate('確認なしで全て許可します')
  }
}

export const PERMISSION_MODE_ICONS: Record<
  PermissionMode,
  React.ComponentType<{ className?: string }>
> = {
  ask: Hand,
  'accept-edits': FilePenLine,
  auto: ShieldCheck,
  workspace: ShieldCheck,
  'full-access': ShieldAlert
}

/** The label of a stored permission choice (a bot record's, or a conversation's). */
export function permissionChoiceLabel(choice: PermissionChoice, agent: AgentKind): string {
  void agent
  return choice === 'own' ? translate('チャットの既定と同じ') : PERMISSION_MODE_LABELS[choice]
}

/**
 * The Bot settings root's Permissions row value (batch BD; Orca
 * 5c503b493's useBotPermissionRowValue): a pinned mode shows its
 * label; 'own' shows a Default badge plus the resolved mode — the
 * chat default run through the agent's supported modes ('エージェント
 * 自身の設定' when the chat default itself defers to the agent's own
 * settings). Until the chat default has loaded, an 'own' bot keeps
 * the old 'same as chats' label rather than a possibly wrong
 * resolution. Orca's paired-host/offline branches have no Manta
 * counterpart (single host, no offline host), and no Manta agent
 * asks no approvals, so those rows are not shown. The badge classes
 * are Orca's (MIT).
 */
export function botPermissionRowValue(
  bot: Pick<BotSummary, 'agent' | 'permissionMode'>,
  chatDefault: PermissionChoice,
  chatDefaultLoaded: boolean
): React.ReactNode {
  if (!chatDefaultLoaded && bot.permissionMode === 'own') {
    return translate('チャットの既定と同じ')
  }
  const resolved = resolveBotDefaultPermission(
    supportedPermissionModes(bot.agent),
    bot.permissionMode,
    chatDefault
  )
  if (bot.permissionMode !== 'own') {
    return PERMISSION_MODE_LABELS[resolved.choice as PermissionMode]
  }
  const label =
    resolved.choice === 'own'
      ? translate('エージェント自身の設定')
      : PERMISSION_MODE_LABELS[resolved.choice]
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className="inline-flex h-4 shrink-0 items-center rounded border border-input px-[5px] text-[10.5px] font-medium leading-4 text-muted-foreground">
        {translate('既定')}
      </span>
      <span>{label}</span>
    </span>
  )
}

/**
 * The 'own' row's detail on the Permissions page (batch BD; Orca
 * 5c503b493's Default row): the resolved mode the bot would start in,
 * with the fallback spelled out when the agent lacks the configured
 * mode. Orca links on to Settings → Agents here; Manta's chat
 * default is edited on this same page, so there is no link to open.
 */
export function botPermissionDefaultDetail(
  agent: AgentKind,
  chatDefault: PermissionChoice,
  chatDefaultLoaded: boolean
): string {
  if (!chatDefaultLoaded) {
    return translate('この Bot はチャットの既定（現在：{value}）に従います', {
      value: permissionChoiceLabel(chatDefault, agent)
    })
  }
  const resolved = resolveBotDefaultPermission(
    supportedPermissionModes(agent),
    'own',
    chatDefault
  )
  const label =
    resolved.choice === 'own'
      ? translate('エージェント自身の設定')
      : PERMISSION_MODE_LABELS[resolved.choice]
  const base = translate('この Bot はチャットの既定（現在：{value}）に従います', {
    value: label
  })
  if (!resolved.fellBackFrom) return base
  // One line by design: QA R1 strips only a translate call whose key
  // sits on the same line as the call (batch BB's lesson).
  return `${base} ${translate('チャットの既定は {configured} ですが、{agent} にはそのモードがないため {mode} で始まります', { configured: PERMISSION_MODE_LABELS[resolved.fellBackFrom], agent: agentLabel(agent), mode: label })}`
}

/**
 * The name prefilled into the settings add-account form: the same
 * base + suffix rule main allocates by (accounts.ts
 * allocateAccountName — claude / codex / antigravity, then -2, -3,
 * ...), computed here from the loaded account list. It is only a
 * suggestion in an editable field; main's allocation is the authority
 * on the bot-creation path, which never shows a name field at all.
 */
export function suggestedAccountName(provider: AgentKind, taken: string[]): string {
  const base = provider === 'claude-code' ? 'claude' : provider
  if (!taken.includes(base)) return base
  for (let suffix = 2; ; suffix++) {
    const candidate = `${base}-${suffix}`
    if (!taken.includes(candidate)) return candidate
  }
}
