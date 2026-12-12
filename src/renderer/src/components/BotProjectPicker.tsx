/*
 * The bot's bound-project picker (batch BX): a port of Orca's
 * BotProjectPicker (src/renderer/src/components/settings/bots/
 * BotProjectPicker.tsx, MIT — see THIRD-PARTY-NOTICES.md), adapted
 * to Manta's registry: Orca picks a host repo id; Manta picks a
 * registry project by slug. For the single-folder flow the native
 * folder chooser replaces the registry search (BENCHMARK §91).
 */
import type React from 'react'
import { useEffect, useState } from 'react'
import { Folder } from 'lucide-react'

import type { ProjectRef } from '@renderer/types'
import { t } from '@renderer/lib/i18n'
import { cn } from '@renderer/lib/class-names'
import { Button } from './ui/button'
import { Popover, PopoverContent, PopoverTrigger } from './ui/popover'

function ProjectMark(props: {
  icon?: string
  color?: string
  className?: string
}): React.JSX.Element {
  return (
    <span
      className={cn(
        'flex size-4 shrink-0 items-center justify-center',
        props.className
      )}
      style={props.color ? { color: props.color } : undefined}
      aria-hidden
    >
      <Folder className="size-3.5" />
    </span>
  )
}

export function BotProjectPicker(props: {
  value: ProjectRef | null
  valueRef: string | null
  onChange: (ref: string | null) => Promise<void>
}): React.JSX.Element {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const change = async (action: 'choose' | 'unlink'): Promise<void> => {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      if (action === 'unlink') {
        await props.onChange(null)
        return
      }
      const path = await window.manta.pickFolder()
      if (!path || path === props.value?.path) return
      // Resolve just the chosen directory. The registry reuses existing
      // entries by path without scanning children or editing shared fields.
      const [result] = await window.manta.importProjects([path])
      if (!result?.name || result.status === 'failed') {
        throw new Error(result?.error || t('フォルダを登録できませんでした。'))
      }
      await props.onChange(result.name)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div data-inset-row="" className="px-3 py-2.5 text-[13px] [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-0 flex-1 basis-48">
          <div className="font-medium">
            {props.value?.name ?? props.valueRef ?? t('プロジェクトは紐付いていません')}
          </div>
          <div className="text-xs leading-relaxed text-muted-foreground">
            {props.value?.path ?? (props.valueRef
              ? t('紐付け先が見つかりません。')
              : t('ワーカーが作業するフォルダを選んでください。'))}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Button size="xs" variant="outline" disabled={busy} onClick={() => void change('choose')}>
            {props.valueRef ? t('変更') : t('フォルダーを選ぶ')}
          </Button>
          {props.valueRef && (
            <Button size="xs" variant="ghost" disabled={busy} className="text-muted-foreground"
              onClick={() => void change('unlink')}>
              {t('解除')}
            </Button>
          )}
        </div>
      </div>
      {error && <p role="alert" className="mt-2 text-xs text-destructive">{error}</p>}
    </div>
  )
}

/**
 * The panel's bound-project chip (batch BX): a port of Orca's
 * BotProjectContextChip (src/renderer/src/components/bots/
 * BotProjectContextChip.tsx, MIT — see THIRD-PARTY-NOTICES.md) — a
 * quiet row in the panel's activity tab (after Items, before the
 * automations) whose popover summarizes what the binding carries:
 * the folder and kind, the env keys riding the bot's sessions, the
 * granted secrets out of the declared ones, and the project's skill
 * count, with footer routes to the bot settings and the project
 * settings. Orca's summary also lists member repos, an instructions
 * path and MCP servers; Manta's registry projects have none of
 * those fields (BENCHMARK §82), so the rows are absent rather than
 * empty.
 */
export function BotProjectContextChip(props: {
  botName: string
  project: ProjectRef
  /** The bot's granted secret names for this project. */
  grants: string[]
  onOpenBotSettings: () => void
  onOpenProjectSettings: () => void
}): React.JSX.Element {
  const { project } = props
  const [skillsCount, setSkillsCount] = useState<number | null>(null)
  useEffect(() => {
    let live = true
    setSkillsCount(null)
    void window.manta
      .getSkillProjectViews(props.botName, [project.path])
      .then((views) => {
        if (!live) return
        const view = views.find((entry) => entry.path === project.path)
        setSkillsCount(view && view.status === 'local' ? view.skills.length : 0)
      })
      .catch(() => {
        if (live) setSkillsCount(null)
      })
    return () => {
      live = false
    }
  }, [props.botName, project.path])
  const envKeys = Object.keys(project.env ?? {})
  const declaredSecrets = project.secrets ?? []
  const grantedCount = declaredSecrets.filter((secret) =>
    props.grants.includes(secret.name)
  ).length
  const summaryRow = (label: string, value: string): React.JSX.Element => (
    <div className="flex items-baseline gap-2 px-3 py-1 text-[13px]">
      <span className="w-20 shrink-0 text-xs text-muted-foreground">{label}</span>
      <span className="min-w-0 flex-1 truncate" title={value}>
        {value}
      </span>
    </div>
  )
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] outline-none transition-colors hover:bg-accent/40 focus-visible:bg-accent/40"
        >
          <ProjectMark icon={project.icon} color={project.color} />
          <span className="min-w-0 flex-1 truncate font-medium">{project.name}</span>
          <span className="shrink-0 text-xs text-muted-foreground">
            {project.kind === 'git' ? 'Git' : t('フォルダ')}
          </span>
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[min(320px,calc(100vw-1rem))] p-0">
        <div className="flex flex-col py-2">
          <div className="flex items-center gap-2 px-3 pb-1.5">
            <ProjectMark icon={project.icon} color={project.color} />
            <span className="min-w-0 flex-1 truncate text-[13px] font-medium">
              {project.name}
            </span>
          </div>
          {summaryRow(t('フォルダ'), project.path)}
          {summaryRow(
            t('環境変数'),
            envKeys.length > 0 ? envKeys.join(', ') : t('なし')
          )}
          {summaryRow(
            t('秘密情報'),
            t('{granted} / {total} 件を許可', {
              granted: grantedCount,
              total: declaredSecrets.length
            })
          )}
          {summaryRow(
            t('スキル'),
            skillsCount === null ? '…' : t('{count} 件', { count: skillsCount })
          )}
          <div className="mt-1.5 flex flex-col gap-0.5 border-t border-border px-1 pt-1.5">
            <button
              type="button"
              onClick={props.onOpenBotSettings}
              className="rounded-md px-2 py-1.5 text-left text-[13px] outline-none hover:bg-accent/60 focus-visible:bg-accent/60"
            >
              {t('Bot 設定で管理')}
            </button>
            <button
              type="button"
              onClick={props.onOpenProjectSettings}
              className="rounded-md px-2 py-1.5 text-left text-[13px] outline-none hover:bg-accent/60 focus-visible:bg-accent/60"
            >
              {t('プロジェクト設定を開く')}
            </button>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  )
}
