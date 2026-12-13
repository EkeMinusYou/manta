import { t as translate } from '@renderer/lib/i18n'
import type { WorkerSummary } from '@renderer/types'
import { PERMISSION_MODE_LABELS } from '@renderer/lib/agent-permissions'

export function ApprovalModeStatus({ mode }: { mode?: WorkerSummary['approvalMode'] }): React.JSX.Element | null {
  if (!mode) return null
  const { active, next } = mode
  return (
    <span role="status" className="block text-xs text-muted-foreground">
      {active && translate('現在の承認：{mode}', { mode: PERMISSION_MODE_LABELS[active] })}
      {active && active !== next && ' · '}
      {active !== next && (
        <span className="text-foreground">
          {translate('次のターンから：{mode}', { mode: PERMISSION_MODE_LABELS[next] })}
        </span>
      )}
    </span>
  )
}
