/*
 * The bot's bound-project picker (batch BX): a port of Orca's
 * BotProjectPicker (src/renderer/src/components/settings/bots/
 * BotProjectPicker.tsx, MIT — see THIRD-PARTY-NOTICES.md), adapted
 * to Manta's registry: Orca picks a host repo id; Manta picks a
 * registry project by slug. The anatomy is Orca's: a pill trigger
 * (the bound project as a rounded pill with its mark, name and a
 * clear button; unbound, a dashed "link" pill), and a popover with
 * a search field, a None (standalone) item, one item per project
 * with its path, and a footer route to project management.
 * Registering a project is NOT this component's job — the settings
 * section carries the register/import rows; the picker only binds
 * what the registry already holds.
 */
import type React from 'react'
import { useEffect, useMemo, useState } from 'react'
import { Check, Folder, Link2, Search, X } from 'lucide-react'

import type { ProjectRef, ProjectSummary } from '@renderer/types'
import { t } from '@renderer/lib/i18n'
import { cn } from '@renderer/lib/class-names'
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
  /** The host registry's projects, in registry order. */
  projects: ProjectSummary[]
  /** The bound project, resolved (null when unbound or dangling). */
  value: ProjectRef | null
  /** The bound project's registry slug (null when unbound). */
  valueRef: string | null
  onChange: (ref: string | null) => void
  /** The popover footer's route to the host Projects page. */
  onManageProjects: () => void
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const shown = useMemo(() => {
    const needle = query.trim().toLowerCase()
    if (!needle) return props.projects
    return props.projects.filter(
      (project) =>
        (project.displayName ?? project.name).toLowerCase().includes(needle) ||
        project.name.toLowerCase().includes(needle) ||
        project.path.toLowerCase().includes(needle)
    )
  }, [props.projects, query])
  const pick = (ref: string | null): void => {
    setOpen(false)
    props.onChange(ref)
  }
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        setQuery('')
      }}
    >
      <PopoverTrigger asChild>
        {props.value ? (
          <span className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-border bg-background py-1 pr-1 pl-2.5 text-[13px]">
            <ProjectMark icon={props.value.icon} color={props.value.color} />
            <span className="min-w-0 truncate font-medium">{props.value.name}</span>
            <button
              type="button"
              aria-label={t('紐付けを外す')}
              className="flex size-4.5 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors outline-none hover:bg-accent hover:text-foreground focus-visible:bg-accent"
              onClick={(event) => {
                event.stopPropagation()
                props.onChange(null)
              }}
              onPointerDown={(event) => event.stopPropagation()}
            >
              <X className="size-3" />
            </button>
          </span>
        ) : (
          <button
            type="button"
            className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-dashed border-muted-foreground/50 px-2.5 py-1 text-[13px] text-muted-foreground transition-colors outline-none hover:bg-accent/40 hover:text-foreground focus-visible:bg-accent/40"
          >
            <Link2 className="size-3.5 shrink-0" />
            <span className="truncate">{t('プロジェクトに紐付ける')}</span>
          </button>
        )}
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[min(360px,calc(100vw-1rem))] p-0">
        <div className="flex flex-col">
          <div className="flex items-center gap-2 border-b border-border px-3 py-2">
            <Search className="size-4 shrink-0 text-muted-foreground" />
            <input
              autoFocus
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t('プロジェクトを検索')}
              aria-label={t('プロジェクトを検索')}
              className="min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-muted-foreground"
            />
          </div>
          <div className="max-h-64 overflow-y-auto p-1">
            <button
              type="button"
              onClick={() => pick(null)}
              className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] outline-none hover:bg-accent/60 focus-visible:bg-accent/60"
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">
                  {t('なし（スタンドアロン）')}
                </span>
                <span className="block truncate text-xs text-muted-foreground">
                  {t('プロジェクトなしで動きます')}
                </span>
              </span>
              {props.valueRef === null && (
                <Check className="size-4 shrink-0 text-muted-foreground" />
              )}
            </button>
            {shown.length === 0 ? (
              <p className="px-2 py-3 text-xs text-muted-foreground">
                {props.projects.length === 0
                  ? t('プロジェクトがまだ登録されていません。')
                  : t('検索に一致するプロジェクトがありません。')}
              </p>
            ) : (
              shown.map((project) => {
                const selected = props.valueRef === project.name
                return (
                  <button
                    key={project.name}
                    type="button"
                    onClick={() => pick(project.name)}
                    className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] outline-none hover:bg-accent/60 focus-visible:bg-accent/60"
                  >
                    <ProjectMark icon={project.icon} color={project.color} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">
                        {project.displayName ?? project.name}
                      </span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {project.path}
                      </span>
                    </span>
                    {selected && (
                      <Check className="size-4 shrink-0 text-muted-foreground" />
                    )}
                  </button>
                )
              })
            )}
          </div>
          <div className="border-t border-border p-1">
            <button
              type="button"
              onClick={() => {
                setOpen(false)
                props.onManageProjects()
              }}
              className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] text-muted-foreground outline-none hover:bg-accent/60 hover:text-foreground focus-visible:bg-accent/60"
            >
              {t('プロジェクトを管理')}
            </button>
          </div>
        </div>
      </PopoverContent>
    </Popover>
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
