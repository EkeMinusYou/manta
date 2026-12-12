/*
 * The project registry's folder import dialog (batch BV): pick a
 * folder, scan it for the git repositories nested inside (main's
 * projects:scanFolder — Orca's nested-repo scan, BENCHMARK §81),
 * and register the checked ones through the registry's create path.
 *
 * The checklist anatomy is Orca's NestedRepoChecklist (select-all
 * row with an indeterminate state and a selected-of-total count,
 * one checkbox row per repo), adapted to Manta's registry: rows
 * whose folder is already registered are disabled and badged (the
 * registry dedupes by path, so re-registering is not an option),
 * the select-all total counts only selectable rows, and each row
 * shows its full path plus the slug it will register as — Manta's
 * registry is path-keyed and bulk imports routinely carry duplicate
 * folder names, where Orca's path-context display labels would be
 * ambiguous. Imported entries are ordinary registry entries; the
 * dialog never binds them to any bot itself — both callers (the
 * host page, a bot's project section) just refresh the registry
 * lists, and binding is the bot page picker's job (batch BX).
 */
import type React from 'react'
import { useCallback, useEffect, useState } from 'react'
import { GitBranch } from 'lucide-react'

import { t } from '@renderer/lib/i18n'
import { cn } from '@renderer/lib/class-names'
import type {
  FolderScanResult,
  ProjectImportResultEntry,
  RepoScanCandidate
} from '@renderer/types'
import { Button } from './ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from './ui/dialog'
import { Input } from './ui/input'

export function ProjectImportDialog(props: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Registry slugs of the newly imported projects, in import order. */
  onImported: (names: string[]) => void
}): React.JSX.Element {
  const [folderPath, setFolderPath] = useState('')
  const [scanning, setScanning] = useState(false)
  const [scan, setScan] = useState<FolderScanResult | null>(null)
  const [scanError, setScanError] = useState<string | null>(null)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [importing, setImporting] = useState(false)
  const [results, setResults] = useState<ProjectImportResultEntry[] | null>(null)

  useEffect(() => {
    if (!props.open) return
    setFolderPath('')
    setScanning(false)
    setScan(null)
    setScanError(null)
    setSelected(new Set())
    setImporting(false)
    setResults(null)
  }, [props.open])

  const runScan = useCallback(async (path: string): Promise<void> => {
    const trimmed = path.trim()
    if (!trimmed) return
    setScanning(true)
    setScanError(null)
    setScan(null)
    setResults(null)
    try {
      const result = await window.manta.scanProjectFolder(trimmed)
      setScan(result)
      setSelected(
        new Set(
          result.candidates
            .filter((candidate) => !candidate.alreadyRegistered)
            .map((candidate) => candidate.path)
        )
      )
    } catch (err) {
      setScanError(err instanceof Error ? err.message : String(err))
    } finally {
      setScanning(false)
    }
  }, [])

  const pickFolder = async (): Promise<void> => {
    const path = await window.manta.pickFolder()
    if (!path) return
    setFolderPath(path)
    await runScan(path)
  }

  const selectable = (scan?.candidates ?? []).filter(
    (candidate) => !candidate.alreadyRegistered
  )
  const allSelected =
    selectable.length > 0 && selectable.every((candidate) => selected.has(candidate.path))
  const someSelected = selectable.some((candidate) => selected.has(candidate.path))
  const selectAllRef = useCallback(
    (checkbox: HTMLInputElement | null) => {
      if (checkbox) checkbox.indeterminate = someSelected && !allSelected
    },
    [someSelected, allSelected]
  )

  const toggleAll = (): void => {
    setSelected(
      allSelected
        ? new Set()
        : new Set(selectable.map((candidate) => candidate.path))
    )
  }

  const toggleOne = (candidate: RepoScanCandidate, checked: boolean): void => {
    setSelected((previous) => {
      const next = new Set(previous)
      if (checked) next.add(candidate.path)
      else next.delete(candidate.path)
      return next
    })
  }

  const runImport = async (): Promise<void> => {
    if (selected.size === 0 || importing) return
    setImporting(true)
    try {
      const entries = await window.manta.importProjects([...selected])
      const importedNames = entries
        .filter((entry) => entry.status === 'imported' && entry.name)
        .map((entry) => entry.name as string)
      if (importedNames.length > 0) props.onImported(importedNames)
      const failures = entries.filter((entry) => entry.status === 'failed')
      if (failures.length === 0) {
        props.onOpenChange(false)
      } else {
        setResults(entries)
      }
    } catch (err) {
      setScanError(err instanceof Error ? err.message : String(err))
    } finally {
      setImporting(false)
    }
  }

  const importedCount = (results ?? []).filter(
    (entry) => entry.status === 'imported'
  ).length
  const failures = (results ?? []).filter((entry) => entry.status === 'failed')

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('フォルダから取り込む')}</DialogTitle>
          <DialogDescription>
            {t('選んだフォルダーの中にある Git リポジトリをスキャンします。登録するものを選んでください。')}
          </DialogDescription>
        </DialogHeader>
        {results ? (
          <div className="flex flex-col gap-3">
            <p className="text-sm">
              {t('{count} 件を登録しました。', { count: importedCount })}
            </p>
            {failures.length > 0 && (
              <div className="flex flex-col gap-1">
                <p className="text-xs font-medium text-muted-foreground">
                  {t('登録できなかったフォルダー')}
                </p>
                {failures.map((entry) => (
                  <p key={entry.path} className="text-sm">
                    {entry.path}
                    {entry.error && (
                      <span className="text-muted-foreground"> — {entry.error}</span>
                    )}
                  </p>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            <div className="flex items-center gap-2">
              <Input
                className="flex-1"
                value={folderPath}
                onChange={(e) => setFolderPath(e.target.value)}
                placeholder="/Users/you/src"
                disabled={scanning || importing}
              />
              <Button
                size="sm"
                variant="outline"
                disabled={scanning || importing}
                onClick={() => void pickFolder()}
              >
                {t('フォルダーを選ぶ')}
              </Button>
              <Button
                size="sm"
                variant="secondary"
                disabled={!folderPath.trim() || scanning || importing}
                onClick={() => void runScan(folderPath)}
              >
                {t('スキャン')}
              </Button>
            </div>
            {scanning && (
              <p className="text-sm text-muted-foreground">{t('スキャン中…')}</p>
            )}
            {scanError && (
              <p className="form-error text-xs text-destructive">{scanError}</p>
            )}
            {scan && scan.candidates.length === 0 && (
              <p className="text-sm text-muted-foreground">
                {t('Git リポジトリが見つかりませんでした。')}
              </p>
            )}
            {scan && scan.candidates.length > 0 && (
              <div className="flex max-h-64 min-h-0 min-w-0 max-w-full flex-col overflow-hidden rounded-md border border-border bg-background/60">
                <label className="flex min-w-0 cursor-pointer items-center gap-2.5 bg-muted/30 px-3 py-2 text-sm hover:bg-muted/50">
                  <input
                    ref={selectAllRef}
                    type="checkbox"
                    className="size-3.5"
                    checked={allSelected}
                    disabled={selectable.length === 0 || importing}
                    onChange={toggleAll}
                    aria-label={allSelected ? t('選択を解除') : t('すべて選択')}
                  />
                  <span className="min-w-0 truncate text-[12.5px] font-semibold text-foreground">
                    {allSelected ? t('選択を解除') : t('すべて選択')}
                  </span>
                  <span className="ml-auto shrink-0 text-[11px] text-muted-foreground">
                    {t('{total} 件中 {selected} 件を選択', {
                      total: selectable.length,
                      selected: selected.size
                    })}
                  </span>
                </label>
                <ul className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
                  {scan.candidates.map((candidate) => (
                    <li key={candidate.path}>
                      <label
                        className={cn(
                          'flex min-w-0 max-w-full items-center gap-2.5 overflow-hidden border-t border-border px-3 py-2 text-sm',
                          !candidate.alreadyRegistered && 'cursor-pointer hover:bg-accent'
                        )}
                      >
                        <input
                          type="checkbox"
                          className="size-3.5 shrink-0"
                          checked={
                            candidate.alreadyRegistered
                              ? false
                              : selected.has(candidate.path)
                          }
                          disabled={candidate.alreadyRegistered || importing}
                          onChange={(event) =>
                            toggleOne(candidate, event.target.checked)
                          }
                        />
                        <GitBranch className="size-3.5 shrink-0 text-muted-foreground" />
                        <span
                          className={cn(
                            'min-w-0 truncate text-[13px] font-medium',
                            selected.has(candidate.path)
                              ? 'text-foreground'
                              : 'text-muted-foreground'
                          )}
                        >
                          {candidate.displayName}
                        </span>
                        <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
                          {candidate.path}
                        </span>
                        {candidate.alreadyRegistered ? (
                          <span className="shrink-0 text-[11px] text-muted-foreground">
                            {t('登録済み')}
                          </span>
                        ) : (
                          <span className="shrink-0 text-[11px] text-muted-foreground">
                            {candidate.suggestedName}
                          </span>
                        )}
                      </label>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {scan?.truncated && (
              <div className="text-[11px] text-muted-foreground">
                <p>{t('一部のスキャン結果のみ表示しています')}</p>
                <p>
                  {t('スキャンは {depth} 階層まで、最大 {repos} 件で止まります。', {
                    depth: scan.maxDepth,
                    repos: scan.maxRepos
                  })}
                </p>
              </div>
            )}
          </div>
        )}
        <DialogFooter>
          {results ? (
            <DialogClose asChild>
              <Button>{t('閉じる')}</Button>
            </DialogClose>
          ) : (
            <>
              <DialogClose asChild>
                <Button variant="ghost">{t('キャンセル')}</Button>
              </DialogClose>
              <Button
                disabled={selected.size === 0 || importing || scanning}
                onClick={() => void runImport()}
              >
                {t('{count} 件を登録', { count: selected.size })}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
