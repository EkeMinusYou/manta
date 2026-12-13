import { useCallback, useEffect, useRef, useState } from 'react'
import { ChevronRight } from 'lucide-react'
import { Button } from '@renderer/components/ui/button'
import { Input } from '@renderer/components/ui/input'
import { Textarea } from '@renderer/components/ui/textarea'
import { t as translate } from '@renderer/lib/i18n'
import type { ProjectRef, ProjectSecretDeclaration } from '@renderer/types'
import { FormSelect } from '@renderer/components/settings/SettingsPrimitives'

/**
 * One registered project's environment editor (batch L, F8): literal
 * env values, and secret declarations whose values live in the macOS
 * Keychain (only the declaration is stored — a value is never typed
 * or shown here). Saved through the bot's project list.
 */
export function ProjectEnvEditor(props: {
  compact?: boolean
  project: ProjectRef
  onSave: (
    env: Record<string, string>,
    secrets: ProjectSecretDeclaration[]
  ) => Promise<void>
}): React.JSX.Element {
  const { project } = props
  const [open, setOpen] = useState(false)
  const [envRows, setEnvRows] = useState<Array<{ name: string; value: string }>>([])
  const [secretRows, setSecretRows] = useState<ProjectSecretDeclaration[]>([])
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (open) return
    setEnvRows(
      Object.entries(project.env ?? {}).map(([name, value]) => ({ name, value }))
    )
    setSecretRows((project.secrets ?? []).map((secret) => ({ ...secret })))
  }, [project, open])

  const envCount =
    Object.keys(project.env ?? {}).length + (project.secrets?.length ?? 0)
  if (!open) {
    return (
      <div data-inset-row="" data-settings-row="" className="flex items-center gap-3 px-3 py-2 text-[13px]">
        <div className="min-w-0 flex-1">
          <div data-slot="label" className="truncate font-medium">
            {props.compact ? translate('環境変数') : project.name + translate('の環境変数')}
          </div>
          <p className="text-xs leading-relaxed text-muted-foreground">
            {props.compact
              ? translate('このプロジェクトを使う Bot とワーカーで共有します。')
              : translate('ワーカーの実行時に渡す環境変数とシークレット')}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Button
            size="xs"
            variant="ghost"
            className="text-muted-foreground"
            onClick={() => setOpen(true)}
          >
            {translate('編集')}{envCount > 0 ? translate('（{envCount}）', { envCount: envCount }) : ''}
          </Button>
        </div>
      </div>
    )
  }
  return (
    <div data-inset-row="" data-settings-row="" className="space-y-2 px-3 py-2">
      <p className="text-xs leading-relaxed text-muted-foreground">
        {translate("環境変数は紐付けた Bot にも渡されます。Bot に渡すシークレットは個別に許可してください。値は実行時に macOS キーチェーンから読み取ります。")}</p>
      {envRows.map((row, index) => (
        <div key={index} className="flex flex-wrap items-center gap-2">
          <Input
            className="h-8 min-w-0 flex-1 basis-32"
            value={row.name}
            placeholder="NAME"
            autoComplete="off"
            spellCheck={false}
            onChange={(e) =>
              setEnvRows((rows) =>
                rows.map((r, i) => (i === index ? { ...r, name: e.target.value } : r))
              )
            }
          />
          <Input
            className="h-8 min-w-0 flex-1 basis-32"
            value={row.value}
            placeholder={translate('値')}
            autoComplete="off"
            spellCheck={false}
            onChange={(e) =>
              setEnvRows((rows) =>
                rows.map((r, i) => (i === index ? { ...r, value: e.target.value } : r))
              )
            }
          />
          <Button
            size="xs"
            variant="ghost"
            className="text-muted-foreground"
            onClick={() =>
              setEnvRows((rows) => rows.filter((_, i) => i !== index))
            }
          >
            {translate('削除')}</Button>
        </div>
      ))}
      <Button
        size="xs"
        variant="ghost"
        className="text-muted-foreground"
        onClick={() => setEnvRows((rows) => [...rows, { name: '', value: '' }])}
      >
        {translate('環境変数を追加')}</Button>
      {secretRows.map((row, index) => (
        <div key={index} className="flex flex-wrap items-center gap-2">
          <Input
            className="h-8 min-w-0 flex-1 basis-32"
            value={row.name}
            placeholder="NAME"
            autoComplete="off"
            spellCheck={false}
            onChange={(e) =>
              setSecretRows((rows) =>
                rows.map((r, i) => (i === index ? { ...r, name: e.target.value } : r))
              )
            }
          />
          <Input
            className="h-8 min-w-0 flex-1 basis-32"
            value={row.keychainService}
            placeholder={translate('キーチェーンのサービス名')}
            autoComplete="off"
            spellCheck={false}
            onChange={(e) =>
              setSecretRows((rows) =>
                rows.map((r, i) =>
                  i === index ? { ...r, keychainService: e.target.value } : r
                )
              )
            }
          />
          <Input
            className="h-8 w-36"
            value={row.keychainAccount ?? ''}
            placeholder={translate('アカウント（任意）')}
            autoComplete="off"
            spellCheck={false}
            onChange={(e) =>
              setSecretRows((rows) =>
                rows.map((r, i) =>
                  i === index
                    ? { ...r, keychainAccount: e.target.value || undefined }
                    : r
                )
              )
            }
          />
          <label className="flex items-center gap-1 text-xs text-muted-foreground">
            <input
              type="checkbox"
              checked={row.required ?? false}
              onChange={(e) =>
                setSecretRows((rows) =>
                  rows.map((r, i) =>
                    i === index ? { ...r, required: e.target.checked } : r
                  )
                )
              }
            />
            {translate('必須')}</label>
          <Button
            size="xs"
            variant="ghost"
            className="text-muted-foreground"
            onClick={() =>
              setSecretRows((rows) => rows.filter((_, i) => i !== index))
            }
          >
            {translate('削除')}</Button>
        </div>
      ))}
      <Button
        size="xs"
        variant="ghost"
        className="text-muted-foreground"
        onClick={() =>
          setSecretRows((rows) => [...rows, { name: '', keychainService: '' }])
        }
      >
        {translate('シークレットを追加')}</Button>
      <div className="flex items-center gap-2 pt-1">
        <Button
          size="xs"
          variant="secondary"
          disabled={busy}
          onClick={() => {
            setBusy(true)
            const env: Record<string, string> = {}
            for (const row of envRows) {
              if (row.name.trim()) env[row.name.trim()] = row.value
            }
            void props
              .onSave(
                env,
                secretRows.filter((row) => row.name.trim() && row.keychainService.trim())
              )
              .finally(() => {
                setBusy(false)
                setOpen(false)
              })
          }}
        >
          {translate('保存')}</Button>
        <Button
          size="xs"
          variant="ghost"
          className="text-muted-foreground"
          onClick={() => setOpen(false)}
        >
          {translate('閉じる')}</Button>
      </div>
    </div>
  )
}

/** Only patch the shared base ref. Display fields belong to host settings. */
export function ProjectBaseDetails(props: {
  project: ProjectRef
  onSave: (base: string) => Promise<void>
}): React.JSX.Element {
  const base = props.project.worktreeBaseRef ?? ''
  const [draft, setDraft] = useState(base)
  const [saving, setSaving] = useState(false)
  useEffect(() => setDraft(base), [base])
  return (
    <details data-inset-row="" className="group/base px-3 text-[13px]">
      <summary className="flex cursor-pointer list-none items-center gap-1.5 py-2 text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden">
        <ChevronRight className="size-3.5 group-open/base:rotate-90" />
        {translate('詳細')}
      </summary>
      <div className="space-y-1.5 pb-3">
        <label className="grid gap-1.5">
          {translate('ワークツリーの基点')}
          <Input
            className="h-8 font-mono text-[13px]"
            value={draft}
            disabled={saving}
            placeholder="HEAD"
            onChange={(event) => setDraft(event.target.value)}
          />
        </label>
        <div className="flex flex-wrap items-center justify-end gap-2">
          <p className="flex-auto basis-44 text-xs leading-relaxed text-muted-foreground">
            {translate('このプロジェクトで共有する分岐元です。空欄の場合は HEAD を使います。')}
          </p>
          <Button
            size="xs"
            variant="secondary"
            disabled={saving || draft.trim() === base}
            onClick={() => {
              setSaving(true)
              void props.onSave(draft.trim()).finally(() => setSaving(false))
            }}
          >
            {translate('保存')}
          </Button>
        </div>
      </div>
    </details>
  )
}

/**
 * One project's display editor (batch R; Orca's §18 project rows):
 * the display name, an icon glyph, a color, and the worktree base
 * ref new worker worktrees branch from. Saves to the host registry
 * (projects:update), like the env editor.
 */
export function ProjectDisplayEditor(props: {
  project: ProjectRef
  onSave: (patch: {
    name?: string
    icon?: string
    color?: string
    worktreeBaseRef?: string
  }) => void
}): React.JSX.Element {
  const { project } = props
  const [name, setName] = useState(project.name)
  const [icon, setIcon] = useState(project.icon ?? '')
  const [color, setColor] = useState(project.color ?? '#7c6cf0')
  const [baseRef, setBaseRef] = useState(project.worktreeBaseRef ?? '')
  useEffect(() => {
    setName(project.name)
    setIcon(project.icon ?? '')
    setColor(project.color ?? '#7c6cf0')
    setBaseRef(project.worktreeBaseRef ?? '')
  }, [project.ref, project.name, project.icon, project.color, project.worktreeBaseRef])
  const dirty =
    name.trim() !== project.name ||
    icon !== (project.icon ?? '') ||
    color !== (project.color ?? '#7c6cf0') ||
    baseRef.trim() !== (project.worktreeBaseRef ?? '')
  return (
    <div data-inset-row="" className="@container/project space-y-3 px-3 py-3 text-xs text-muted-foreground">
      <div className="grid min-w-0 gap-3 @min-[420px]/project:grid-cols-[1fr_12rem]">
        <label className="grid min-w-0 gap-1.5">
          {translate('表示名')}
          <Input
            className="h-8 text-[13px] text-foreground"
            value={name}
            onChange={(e) => setName(e.target.value)}
            aria-label={translate('プロジェクトの表示名')}
          />
        </label>
        <div className="flex items-end gap-2">
          <div className="grid min-w-0 flex-1 gap-1.5">
            {translate('アイコン')}
            <FormSelect
              aria-label={translate('アイコン')}
              className="h-8 w-full text-foreground"
              value={icon}
              onValueChange={setIcon}
              options={[
                { value: '', label: translate('アイコンなし') },
                { value: 'folder', label: translate('フォルダ') },
                { value: 'code', label: translate('コード') },
                { value: 'box', label: translate('ボックス') },
                { value: 'star', label: translate('スター') },
                { value: 'flask', label: translate('フラスコ') }
              ]}
            />
          </div>
          <label className="grid gap-1.5">
            {translate('色')}
            <input
              type="color"
              className="h-8 w-10 cursor-pointer rounded-md border border-input bg-transparent p-0.5"
              value={color}
              onChange={(e) => setColor(e.target.value)}
              aria-label={translate('プロジェクトの色')}
            />
          </label>
        </div>
      </div>
      <label className="grid gap-1.5">
        {translate('ワークツリーの基点')}
        <Input
          className="h-8 font-mono text-[13px] text-foreground"
          value={baseRef}
          onChange={(e) => setBaseRef(e.target.value)}
          placeholder="HEAD"
          aria-label={translate('ワークツリーの基点')}
        />
      </label>
      <div className="flex flex-wrap items-center justify-end gap-2">
        <p className="flex-auto basis-56 leading-relaxed">
          {translate('新しい Git ワークツリーの分岐元です。空欄の場合は HEAD を使います。')}
        </p>
        <Button
          size="sm"
          variant="secondary"
          disabled={!dirty || !name.trim()}
          onClick={() => props.onSave({ name: name.trim(), icon, color, worktreeBaseRef: baseRef.trim() })}
        >
          {translate('表示を保存')}
        </Button>
      </div>
    </div>
  )
}

function SetupCandidate({ name, onUse }: {
  name: string
  onUse: (command: string) => void
}): React.JSX.Element {
  const [result, setResult] = useState<Awaited<ReturnType<typeof window.manta.suggestProjectSetup>>>()
  useEffect(() => {
    let active = true
    void window.manta.suggestProjectSetup(name).then(
      (value) => { if (active) setResult(value) },
      () => { if (active) setResult({ status: 'unavailable' }) }
    )
    return () => { active = false }
  }, [name])
  return (
    <div role="status" className="flex flex-wrap items-center gap-2">
      {result?.status === 'found' ? (
        <>
          <code className="text-foreground">{result.command}</code>
          <span className="break-all">{result.source}</span>
          <Button size="xs" variant="outline" onClick={() => onUse(result.command)}>
            {translate('候補を入力')}
          </Button>
        </>
      ) : !result ? translate('候補を確認中…')
        : result.status === 'conflict' ? translate('複数のパッケージ管理ツールのロックファイルがあります。手動で入力してください。')
        : result.status === 'unavailable' ? translate('候補を確認できませんでした。')
        : translate('セットアップ候補は見つかりませんでした。')}
    </div>
  )
}

/**
 * The repository script's trust surface (#97, modelled on Orca's
 * OrcaYamlTrustDialog): the host reads orca.yaml and reports the
 * exact content with its approval state for this project. Nothing
 * runs until the owner approves this content; a changed script
 * reads as changed and needs a fresh approval. Approving re-reads
 * on the host, so the recorded hash is always of bytes main saw.
 */
function RepoSetupTrust(props: {
  name: string
  ownerSetup: boolean
  onChanged?: () => Promise<void>
}): React.JSX.Element | null {
  const [result, setResult] = useState<Awaited<ReturnType<typeof window.manta.repoSetup>>>()
  const [busy, setBusy] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const load = useCallback(() => {
    if (!window.manta.repoSetup) return Promise.resolve()
    return window.manta.repoSetup(props.name).then(
      (value) => { setResult(value) },
      () => { setResult({ status: 'none' }) }
    )
  }, [props.name])
  useEffect(() => { void load() }, [load])
  // The editor stays mounted while its details row is collapsed, so a
  // reopen is the cue to re-check whether the script changed (#97).
  useEffect(() => {
    const details = rootRef.current?.closest('details')
    if (!details) return
    const onToggle = () => { if (details.open) void load() }
    details.addEventListener('toggle', onToggle)
    return () => details.removeEventListener('toggle', onToggle)
  }, [load, result])
  if (!result || result.status === 'none') return null
  if (result.status !== 'found') {
    return (
      <p role="status" className="leading-relaxed">
        {translate('orca.yaml のセットアップを確認できませんでした。実行されません。')}
      </p>
    )
  }
  const act = (kind: 'approve' | 'revoke') => {
    setBusy(true)
    void (kind === 'approve'
      ? window.manta.approveRepoSetup(props.name, result.contentHash)
      : window.manta.revokeRepoSetup(props.name)
    ).then(async (value) => {
      setResult(value)
      await props.onChanged?.()
    }, () => {}).finally(() => setBusy(false))
  }
  return (
    <div ref={rootRef} role="status" className="grid gap-1.5" data-repo-setup={props.name}>
      <span>{translate('リポジトリのセットアップ（orca.yaml）')}</span>
      <p className="leading-relaxed">
        {props.ownerSetup
          ? translate('所有者のセットアップが設定されているため、リポジトリのスクリプトは実行しません。')
          : result.approval === 'approved'
            ? translate('承認済みです。内容が変わった場合は実行されず、再確認が必要になります。')
            : result.approval === 'changed'
              ? translate('前回承認した内容から変更されています。実行されません。新しい内容を確認して承認し直してください。')
              : translate('承認されていません。実行されません。内容を確認して承認してください。')}
      </p>
      <pre className="max-h-48 overflow-auto rounded-md border border-border/70 bg-muted/35 px-3 py-2 font-mono text-[13px] whitespace-pre-wrap break-all text-foreground">{result.command}</pre>
      <div className="flex flex-wrap items-center justify-end gap-2">
        <code className="flex-auto basis-56 break-all">sha256 {result.contentHash}</code>
        {result.approval === 'approved' ? (
          <Button size="xs" variant="outline" disabled={busy} onClick={() => act('revoke')}>
            {translate('承認を取り消す')}
          </Button>
        ) : (
          <Button size="xs" variant="secondary" disabled={busy} onClick={() => act('approve')}>
            {translate('この内容で承認')}
          </Button>
        )}
      </div>
    </div>
  )
}

/**
 * One project's access editor (issues #70/#99): the owner-configured
 * worktree setup command, the writable external directories a
 * Workspace access run may read and write like its own tree, the
 * legacy read-only registrations (never silently promoted), and any
 * stored entries that no longer take effect, with their reasons.
 * All save to the host registry (projects:update); adding or
 * removing a directory saves at once, drafts stay put when a save
 * is refused, and everything defaults to empty.
 */
export function ProjectAccessEditor(props: {
  project: ProjectRef
  onSave: (patch: {
    setupCommand?: string
    externalReadDirs?: string[]
    externalDirs?: string[]
  }) => Promise<void>
  onRepoTrustChanged?: () => Promise<void>
}): React.JSX.Element {
  const { project } = props
  const [setupDraft, setSetupDraft] = useState(project.setupCommand ?? '')
  const [extDraft, setExtDraft] = useState('')
  const [extWritableDraft, setExtWritableDraft] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    setSetupDraft(project.setupCommand ?? '')
  }, [project.ref, project.setupCommand])
  const dirs = project.externalReadDirs ?? []
  const writableDirs = project.externalDirs ?? []
  const issues = project.externalDirIssues ?? []
  const setupDirty = setupDraft.trim() !== (project.setupCommand ?? '')
  const save = async (patch: {
    setupCommand?: string
    externalReadDirs?: string[]
    externalDirs?: string[]
  }): Promise<boolean> => {
    setBusy(true)
    try {
      await props.onSave(patch)
      return true
    } catch {
      return false
    } finally {
      setBusy(false)
    }
  }
  return (
    <div data-project-access={project.ref} data-inset-row="" className="@container/project-access space-y-3 px-3 py-3 text-xs text-muted-foreground">
      <label className="grid gap-1.5">
        {translate('ワークツリーのセットアップ')}
        <Textarea
          className="font-mono text-[13px] text-foreground"
          value={setupDraft}
          disabled={busy}
          rows={3}
          aria-label={translate('ワークツリーのセットアップ')}
          onChange={(event) => setSetupDraft(event.target.value)}
        />
      </label>
      {project.kind === 'git' && !project.setupCommand && !setupDraft && !busy && (
        <SetupCandidate name={project.ref} onUse={setSetupDraft} />
      )}
      <div className="flex flex-wrap items-center justify-end gap-2">
        <p className="flex-auto basis-56 leading-relaxed">
          {translate('Git ワークツリーで実行し、完了を待ちます。空欄なら実行しません。失敗後やコマンド変更後は再実行します。外部通信が可能で、依存パッケージのスクリプトも動くため、信頼できるプロジェクトに限ってください。')}
        </p>
        <Button
          size="sm"
          variant="secondary"
          disabled={busy || !setupDirty}
          onClick={() => save({ setupCommand: setupDraft.trim() })}
        >
          {translate('セットアップを保存')}
        </Button>
      </div>
      {project.kind === 'git' && (
        <RepoSetupTrust
          name={project.ref}
          ownerSetup={!!project.setupCommand}
          onChanged={props.onRepoTrustChanged}
        />
      )}
      <div data-external-writable="" className="grid gap-1.5">
        <span>{translate('外部ディレクトリ（読み書き可能）')}</span>
        <p className="leading-relaxed">
          {translate('Workspace access のときだけ、元のワークスペースと同じ権限で読み書きできます。機密ファイル・リンク・.git・通信の制限もワークスペースと同じです。そのため git pull はできません。Ask では個別に確認します。')}
        </p>
        {writableDirs.map((dir) => (
          <div key={dir} className="flex items-center gap-2">
            <span className="min-w-0 flex-1 break-all font-mono text-[13px] text-foreground">{dir}</span>
            <Button
              size="xs"
              variant="ghost"
              disabled={busy}
              onClick={() =>
                void save({ externalDirs: writableDirs.filter((candidate) => candidate !== dir) })
              }
            >
              {translate('削除')}
            </Button>
          </div>
        ))}
        <div className="flex flex-wrap items-center gap-2">
          <Input
            className="min-w-0 flex-1 font-mono text-[13px] text-foreground"
            value={extWritableDraft}
            disabled={busy}
            placeholder="/Users/you/src/other-project"
            aria-label={translate('外部ディレクトリ（読み書き可能）')}
            onChange={(event) => setExtWritableDraft(event.target.value)}
          />
          <Button
            size="xs"
            variant="outline"
            disabled={busy}
            onClick={() => {
              void window.manta.pickFolder().then((path) => {
                if (path) setExtWritableDraft(path)
              })
            }}
          >
            {translate('フォルダーを選ぶ')}
          </Button>
          <Button
            size="xs"
            variant="secondary"
            disabled={busy || !extWritableDraft.trim()}
            onClick={() => {
              void save({ externalDirs: [...writableDirs, extWritableDraft.trim()] })
                .then((ok) => {
                  if (ok) setExtWritableDraft('')
                })
            }}
          >
            {translate('追加')}
          </Button>
        </div>
      </div>
      <div data-external-readonly="" className="grid gap-1.5">
        <span>{translate('外部読取専用ディレクトリ')}</span>
        <p className="leading-relaxed">
          {translate('従来の登録は読み書き可能には自動で昇格しません。Workspace access のときだけ読取専用で参照できます。読み書き可能にする場合は上の「外部ディレクトリ（読み書き可能）」に追加してください。')}
        </p>
        {dirs.map((dir) => (
          <div key={dir} className="flex items-center gap-2">
            <span className="min-w-0 flex-1 break-all font-mono text-[13px] text-foreground">{dir}</span>
            <Button
              size="xs"
              variant="ghost"
              disabled={busy}
              onClick={() =>
                void save({ externalReadDirs: dirs.filter((candidate) => candidate !== dir) })
              }
            >
              {translate('削除')}
            </Button>
          </div>
        ))}
        <div className="flex flex-wrap items-center gap-2">
          <Input
            className="min-w-0 flex-1 font-mono text-[13px] text-foreground"
            value={extDraft}
            disabled={busy}
            placeholder="/Users/you/src/other-project"
            aria-label={translate('外部読取専用ディレクトリ')}
            onChange={(event) => setExtDraft(event.target.value)}
          />
          <Button
            size="xs"
            variant="outline"
            disabled={busy}
            onClick={() => {
              void window.manta.pickFolder().then((path) => {
                if (path) setExtDraft(path)
              })
            }}
          >
            {translate('フォルダーを選ぶ')}
          </Button>
          <Button
            size="xs"
            variant="secondary"
            disabled={busy || !extDraft.trim()}
            onClick={() => {
              void save({ externalReadDirs: [...dirs, extDraft.trim()] })
                .then((ok) => {
                  if (ok) setExtDraft('')
                })
            }}
          >
            {translate('追加')}
          </Button>
        </div>
      </div>
      {issues.length > 0 && (
        <div data-external-issues="" className="grid gap-1.5">
          <span>{translate('無効な外部ディレクトリ')}</span>
          <p className="leading-relaxed">
            {translate('次の登録は無効で、Workspace access では使われません。')}
          </p>
          {issues.map((issue, index) => (
            <div
              key={issue.list + ':' + issue.path + ':' + index}
              className="flex items-center gap-2"
            >
              <span className="min-w-0 flex-1 break-all font-mono text-[13px] text-foreground">
                {issue.path}
                {' — '}
                {translate('理由: {reason}', { reason: issue.reason })}
              </span>
              <Button
                size="xs"
                variant="ghost"
                disabled={busy}
                onClick={() => void save({ externalReadDirs: dirs, externalDirs: writableDirs })}
              >
                {translate('削除')}
              </Button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
