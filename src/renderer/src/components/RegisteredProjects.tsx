import { memo, useRef, useState, type ReactNode } from 'react'
import { ChevronRight, Search, X } from 'lucide-react'
import { t } from '@renderer/lib/i18n'
import type { ProjectSummary } from '@renderer/types'
import { Button } from './ui/button'
import { Input } from './ui/input'

type ProjectDetails = (project: ProjectSummary) => ReactNode

// The browser owns disclosure and keyboard handling. Stay mounted after first
// open so closing a row or filtering it out never discards an editor's draft.
const ProjectRow = memo(function ProjectRow({ project, renderDetails }: {
  project: ProjectSummary
  renderDetails: ProjectDetails
}) {
  const [visited, setVisited] = useState(false)
  const label = project.displayName ?? project.name
  return (
    <details
      data-project-row={project.name}
      className="group/project"
      onToggle={(event) => { if (event.currentTarget.open) setVisited(true) }}
    >
      <summary
        className="flex cursor-pointer list-none items-center gap-2 rounded-md px-2 py-2 hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring [&::-webkit-details-marker]:hidden"
        title={label + '\n' + project.path}
      >
        <ChevronRight aria-hidden className="size-3.5 shrink-0 text-muted-foreground group-open/project:rotate-90" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-medium">{label}</span>
          {/* Preserve the distinguishing folder suffix when paths share a long prefix. */}
          <span dir="rtl" className="block truncate text-left text-xs text-muted-foreground">
            <bdi dir="ltr">{project.path}</bdi>
          </span>
        </span>
        <span className="shrink-0 text-xs text-muted-foreground">
          {project.kind === 'git' ? 'Git' : t('フォルダ')}
        </span>
      </summary>
      {visited && renderDetails(project)}
    </details>
  )
})

export function RegisteredProjects({ projects, children }: {
  projects: ProjectSummary[]
  children: ProjectDetails
}): React.JSX.Element {
  const [query, setQuery] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const term = query.trim().toLowerCase()
  const matches = projects.map(({ name, displayName, path }) =>
    [displayName, name, path].some(value => value?.toLowerCase().includes(term))
  )
  if (!projects.length) {
    return <p className="py-3 text-[13px] text-muted-foreground">{t('プロジェクトがまだ登録されていません。')}</p>
  }
  return (
    <div className="py-1.5">
      <div className="relative my-2">
        <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          ref={input}
          variant="sidebarSearch"
          inset="sidebarSearchIcon"
          adornment="clearButton"
          placeholder={t('プロジェクトを検索')}
          aria-label={t('プロジェクトを検索')}
          value={query}
          onChange={event => setQuery(event.target.value)}
        />
        {query && (
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label={t('検索をクリア')}
            className="absolute top-1/2 right-1.5 -translate-y-1/2"
            onMouseDown={event => event.preventDefault()}
            onClick={() => { setQuery(''); input.current?.focus() }}
          >
            <X />
          </Button>
        )}
      </div>
      {projects.map((project, index) => (
        <div
          key={JSON.stringify([project.name, project.path, project.createdAt])}
          hidden={!matches[index]}
          className="border-t border-border"
        >
          <ProjectRow project={project} renderDetails={children} />
        </div>
      ))}
      {!matches.includes(true) && (
        <p role="status" className="py-3 text-[13px] text-muted-foreground">{t('検索に一致するプロジェクトがありません。')}</p>
      )}
    </div>
  )
}
