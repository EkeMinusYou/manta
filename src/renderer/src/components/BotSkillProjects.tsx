/*
 * The Skills page's linked-project surfaces (batch BN-4): a port of
 * Orca's BotSkillsSection project rows + LinkProjectRow
 * (src/renderer/src/components/settings/bots/BotSkillsSection.tsx,
 * MIT — see THIRD-PARTY-NOTICES.md), adapted to Manta's project
 * model: candidates are the bot's own registered projects (paths),
 * not a host repo registry, and linked skills reach the bot as an
 * instruction list (Orca's listed mode), never as picker commands.
 */
import type React from 'react'
import { useMemo, useState } from 'react'
import { Folder, Info, Plus, Trash2 } from 'lucide-react'

import {
  BOT_MAX_SKILL_PROJECTS,
  type BotSkillProjectView
} from '@shared/bot-skill-projects'
import { t } from '@renderer/lib/i18n'
import { Button } from './ui/button'
import { Input } from './ui/input'
import { Popover, PopoverContent, PopoverTrigger } from './ui/popover'
import { Tooltip, TooltipContent, TooltipTrigger } from './ui/tooltip'

export interface SkillProjectCandidate {
  path: string
  name: string
}

function skillCountLabel(count: number): string {
  return count === 0
    ? t('スキルはありません')
    : t('{count} 件のスキル', { count })
}

/** One linked project: its skills, its skills folder, and its remove button. */
export function SkillProjectLinkedBlock(props: {
  view: BotSkillProjectView
  onRemove: () => void
}): React.JSX.Element {
  const { view } = props
  return (
    <div data-inset-row="" className="px-3 py-2.5 text-[13px]">
      <div className="flex items-center gap-2.5">
        <Folder className="size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate font-medium">{view.name}</span>
        <span className="shrink-0 text-xs whitespace-nowrap text-muted-foreground">
          {view.status === 'local' ? skillCountLabel(view.skills.length) : null}
        </span>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={t('リンクを外す')}
              onClick={props.onRemove}
            >
              <Trash2 />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="left">{t('リンクを外す')}</TooltipContent>
        </Tooltip>
      </div>
      {view.status === 'missing' ? (
        <p className="pt-1 pl-6.5 text-xs text-muted-foreground">
          {t('このプロジェクトはもう登録されていません。')}
        </p>
      ) : view.skills.length === 0 ? (
        <p className="pt-1 pl-6.5 text-xs text-muted-foreground">
          {t('このプロジェクトにはまだスキルがありません。プロジェクトのセットアップでスキルを追加すると、次のチャットから読み込まれます。')}
        </p>
      ) : (
        <>
          <ul className="flex flex-col gap-0.5 pt-1.5 pl-6.5">
            {view.skills.map((skill) => (
              <li key={skill.name} className="flex min-w-0 items-baseline gap-2">
                <span className="shrink-0 font-medium">{skill.name}</span>
                {skill.description ? (
                  <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
                    {skill.description}
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
          {view.skillsDir ? (
            <p className="truncate pt-1.5 pl-6.5 font-mono text-xs text-muted-foreground" title={view.skillsDir}>
              {view.skillsDir}
            </p>
          ) : null}
        </>
      )}
    </div>
  )
}

/** Orca's listed-mode note: the bot gets these skills as a list, not as commands. */
export function LinkedSkillsNote(props: {
  agentLabel: string
  botName: string
}): React.JSX.Element {
  return (
    <div data-inset-row="" className="px-3 py-2.5 text-[13px]">
      <p className="flex gap-2 text-xs text-muted-foreground">
        <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />
        <span>
          <span className="font-medium text-foreground">
            {t('{agent} はこれらのスキルを直接読み込めません。', { agent: props.agentLabel })}
          </span>{' '}
          {t('{name} は指示の中で一覧を受け取り、合うものを読みます。/ メニューには出ません。', {
            name: props.botName
          })}
        </span>
      </p>
    </div>
  )
}

/** The "Link a project" row and its search + checkbox popover (immediate toggles). */
export function SkillProjectLinkRow(props: {
  candidates: SkillProjectCandidate[]
  linked: string[]
  views: Record<string, BotSkillProjectView>
  onChange: (next: string[]) => void
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const shown = useMemo(() => {
    const needle = query.trim().toLowerCase()
    if (!needle) return props.candidates
    return props.candidates.filter(
      (candidate) =>
        candidate.name.toLowerCase().includes(needle) ||
        candidate.path.toLowerCase().includes(needle)
    )
  }, [props.candidates, query])
  const toggle = (path: string): void => {
    props.onChange(
      props.linked.includes(path)
        ? props.linked.filter((entry) => entry !== path)
        : [...props.linked, path].slice(0, BOT_MAX_SKILL_PROJECTS)
    )
  }
  const atCap = props.linked.length >= BOT_MAX_SKILL_PROJECTS
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        setQuery('')
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          data-inset-row=""
          className="flex w-full items-center gap-3 px-3 py-2.5 text-left text-[13px] transition-colors outline-none hover:bg-accent/40 focus-visible:bg-accent/40"
        >
          <span className="flex size-8 shrink-0 items-center justify-center rounded-md border border-dashed border-muted-foreground/50 text-muted-foreground">
            <Plus className="size-4" />
          </span>
          <span className="font-medium">{t('プロジェクトをリンク')}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[min(360px,calc(100vw-1rem))]">
        <div className="flex flex-col gap-1">
          <Input
            autoFocus
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t('プロジェクトを検索')}
            aria-label={t('プロジェクトを検索')}
          />
          <div className="max-h-64 overflow-y-auto">
            {shown.length === 0 ? (
              <p className="px-2 py-3 text-xs text-muted-foreground">
                {props.candidates.length === 0
                  ? t('プロジェクトがまだ登録されていません。')
                  : t('検索に一致するプロジェクトがありません。')}
              </p>
            ) : (
              shown.map((candidate) => {
                const linked = props.linked.includes(candidate.path)
                const view = props.views[candidate.path]
                return (
                  <button
                    key={candidate.path}
                    type="button"
                    disabled={!linked && atCap}
                    onClick={() => toggle(candidate.path)}
                    className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] outline-none hover:bg-accent/60 focus-visible:bg-accent/60 disabled:opacity-50"
                  >
                    <input
                      type="checkbox"
                      className="size-4 shrink-0"
                      checked={linked}
                      tabIndex={-1}
                      readOnly
                      aria-hidden
                    />
                    <span className="min-w-0 flex-1 truncate">{candidate.name}</span>
                    <span className="shrink-0 text-xs text-muted-foreground">
                      {view ? skillCountLabel(view.skills.length) : null}
                    </span>
                  </button>
                )
              })
            )}
          </div>
        </div>
      </PopoverContent>
    </Popover>
  )
}
