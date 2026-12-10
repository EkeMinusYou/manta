/*
 * The bot tool (MCP server) editor dialog (batch BN-4): a port of
 * Orca's BotToolEditor + BotToolDetailsFields + BotToolSecretRows +
 * BotToolPastedServers + AddBotToolDialog
 * (src/renderer/src/components/bots/, MIT — see
 * THIRD-PARTY-NOTICES.md), adapted to Manta's tool model.
 *
 * Adaptations (BENCHMARK §73): the draft holds real secret values
 * (Manta's bot record already carries them to the renderer; Orca's
 * host withholds them and keeps blank = keep), the paste parse runs
 * over Manta's existing parseMcpPaste IPC instead of a synchronous
 * local parse, and there is no execution-context header (the tools
 * page's own foot states where the servers live and when they run).
 */
import type React from 'react'
import { useRef, useState } from 'react'
import { ChevronDown, Eye, EyeOff } from 'lucide-react'

import {
  BOT_TOOL_ENV_NAME_PATTERN,
  BOT_TOOL_HEADER_NAME_PATTERN,
  BOT_TOOL_NAME_PATTERN,
  botToolDraftErrorKey,
  draftFromMcpServer,
  emptyBotToolDraft,
  freeBotToolName,
  mcpServerFromDraft,
  pastedServerLine,
  type BotToolDraft,
  type McpServerShape,
  type ToolSecretRow
} from '@shared/bot-tool-draft'
import { t } from '@renderer/lib/i18n'
import { cn } from '@renderer/lib/class-names'
import { Button } from './ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from './ui/dialog'
import { Input } from './ui/input'
import { Label } from './ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from './ui/select'

type McpServerConfig = McpServerShape & { name: string }

function draftErrorText(key: 'invalid' | 'namesRepeat' | 'rowInvalid'): string {
  switch (key) {
    case 'invalid':
      return t('有効なサーバー名と、URL または実行コマンドを入力してください。')
    case 'namesRepeat':
      return t('ヘッダーや環境変数の名前は重複させないでください。')
    case 'rowInvalid':
      return t('すべての行に有効な名前と値を入力するか、行を削除してください。')
  }
}

// ------------------------------------------------------------ secret rows

function BotToolSecretRows(props: {
  rows: ToolSecretRow[]
  kind: 'header' | 'variable'
  onChange: (rows: ToolSecretRow[]) => void
}): React.JSX.Element {
  const [revealed, setRevealed] = useState<ReadonlySet<string>>(new Set())
  const { rows, kind } = props
  const pattern = kind === 'header' ? BOT_TOOL_HEADER_NAME_PATTERN : BOT_TOOL_ENV_NAME_PATTERN
  const update = (index: number, changes: Partial<ToolSecretRow>): void =>
    props.onChange(rows.map((row, i) => (i === index ? { ...row, ...changes } : row)))
  const toggleReveal = (id: string): void =>
    setRevealed((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  return (
    <div className="space-y-2">
      {rows.map((row, index) => {
        const isRevealed = revealed.has(row.id)
        return (
          <div key={row.id} className="grid grid-cols-1 items-center gap-2 sm:grid-cols-[1fr_1fr_auto]">
            <Input
              variant="code"
              className="min-w-0 flex-1"
              aria-label={
                kind === 'header'
                  ? t('ヘッダー名 {index}', { index: index + 1 })
                  : t('環境変数名 {index}', { index: index + 1 })
              }
              value={row.key}
              maxLength={256}
              aria-invalid={row.key !== '' && !pattern.test(row.key)}
              onChange={(event) => update(index, { key: event.target.value })}
              placeholder={t('名前')}
            />
            <div className="flex min-w-0 flex-1 items-center gap-1">
              <Input
                variant="code"
                data-secret-value=""
                className="min-w-0 flex-1"
                type={isRevealed ? 'text' : 'password'}
                autoComplete="new-password"
                aria-label={
                  kind === 'header'
                    ? t('ヘッダーの値 {index}', { index: index + 1 })
                    : t('環境変数の値 {index}', { index: index + 1 })
                }
                value={row.value}
                maxLength={4096}
                aria-invalid={row.key !== '' && row.value === ''}
                onChange={(event) => update(index, { value: event.target.value })}
                placeholder={t('値')}
              />
              <Button
                type="button"
                variant="muted-field-icon"
                size="icon-xs"
                aria-label={isRevealed ? t('値を隠す') : t('値を表示する')}
                aria-pressed={isRevealed}
                onClick={() => toggleReveal(row.id)}
              >
                {isRevealed ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
              </Button>
            </div>
            <Button
              type="button"
              variant="ghost"
              className="justify-self-end"
              size="sm"
              aria-label={
                kind === 'header'
                  ? t('ヘッダー {index} を削除', { index: index + 1 })
                  : t('環境変数 {index} を削除', { index: index + 1 })
              }
              onClick={() => props.onChange(rows.filter((_, i) => i !== index))}
            >
              {t('削除')}
            </Button>
          </div>
        )
      })}
      <Button
        type="button"
        variant="link"
        size="inlineText"
        onClick={() =>
          props.onChange([
            ...rows,
            { id: `row-${Math.random().toString(36).slice(2, 10)}`, key: '', value: '' }
          ])
        }
      >
        {kind === 'header' ? t('+ ヘッダーを追加') : t('+ 環境変数を追加')}
      </Button>
    </div>
  )
}

// ------------------------------------------------------------ details fields

function BotToolDetailsFields(props: {
  draft: BotToolDraft
  focusName: boolean
  onChange: (draft: BotToolDraft) => void
}): React.JSX.Element {
  const { draft } = props
  const patch = (changes: Partial<BotToolDraft>): void =>
    props.onChange({ ...draft, ...changes })
  return (
    <div className="space-y-3">
      <div className="space-y-1">
        <Label htmlFor="bot-tool-mode">{t('サーバーの種類')}</Label>
        <Select
          value={draft.mode}
          onValueChange={(mode) => {
            if (mode === 'url' || mode === 'command') patch({ mode })
          }}
        >
          <SelectTrigger id="bot-tool-mode" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="url">{t('URL に接続する')}</SelectItem>
            <SelectItem value="command">{t('コマンドを実行する')}</SelectItem>
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-1">
        <Label htmlFor="bot-tool-name">{t('サーバー名')}</Label>
        <Input
          id="bot-tool-name"
          autoFocus={props.focusName}
          maxLength={64}
          aria-invalid={draft.name !== '' && !BOT_TOOL_NAME_PATTERN.test(draft.name)}
          value={draft.name}
          onChange={(event) => patch({ name: event.target.value })}
          autoComplete="off"
        />
      </div>
      {draft.mode === 'url' ? (
        <>
          <div className="space-y-1">
            <Label htmlFor="bot-tool-url">{t('サーバー URL')}</Label>
            <Input
              id="bot-tool-url"
              variant="code"
              value={draft.url}
              onChange={(event) => patch({ url: event.target.value })}
              placeholder="https://example.com/mcp"
            />
          </div>
          <p className="text-xs text-muted-foreground">
            {t('Streamable HTTP · localhost はこの Bot のコンピュータを指します。')}
          </p>
          <div className="space-y-2">
            <Label>{t('ヘッダー')}</Label>
            <BotToolSecretRows
              kind="header"
              rows={draft.headers}
              onChange={(headers) => patch({ headers })}
            />
          </div>
        </>
      ) : (
        <>
          <div className="space-y-1">
            <Label htmlFor="bot-tool-command">{t('実行コマンド')}</Label>
            <Input
              id="bot-tool-command"
              variant="code"
              value={draft.command}
              aria-invalid={
                draft.command !== draft.command.trim() || /[\r\n\0]/.test(draft.command)
              }
              onChange={(event) => patch({ command: event.target.value })}
              placeholder="npx"
            />
          </div>
          <div className="space-y-2">
            <Label>{t('引数')}</Label>
            {draft.args.map((arg, index) => (
              <div key={arg.id} className="flex gap-2">
                <Input
                  variant="code"
                  className="min-w-0 flex-1"
                  aria-label={t('引数 {index}', { index: index + 1 })}
                  value={arg.value}
                  onChange={(event) =>
                    patch({
                      args: draft.args.map((value, i) =>
                        i === index ? { ...value, value: event.target.value } : value
                      )
                    })
                  }
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-label={t('引数 {index} を削除', { index: index + 1 })}
                  onClick={() => patch({ args: draft.args.filter((_, i) => i !== index) })}
                >
                  {t('削除')}
                </Button>
              </div>
            ))}
            <Button
              type="button"
              variant="link"
              size="inlineText"
              onClick={() =>
                patch({
                  args: [
                    ...draft.args,
                    { id: `row-${Math.random().toString(36).slice(2, 10)}`, value: '' }
                  ]
                })
              }
            >
              {t('+ 引数を追加')}
            </Button>
            <p className="text-xs text-muted-foreground">
              {t('1 行に 1 つの引数をそのまま入力します。空白や空の引数も保持されます。')}
            </p>
          </div>
          <div className="space-y-2">
            <Label>{t('環境変数')}</Label>
            <BotToolSecretRows
              kind="variable"
              rows={draft.env}
              onChange={(env) => patch({ env })}
            />
          </div>
        </>
      )}
    </div>
  )
}

// ------------------------------------------------------------ pasted servers

function BotToolPastedServers(props: {
  servers: McpServerConfig[]
  checked: ReadonlySet<string>
  taken: ReadonlySet<string>
  onCheckedChange: (name: string, checked: boolean) => void
}): React.JSX.Element {
  return (
    <div className="space-y-2">
      <p className="text-sm font-medium">
        {t('{count} 件のサーバーが見つかりました', { count: props.servers.length })}
      </p>
      <ul className="divide-y divide-border rounded-lg border border-border px-3">
        {props.servers.map((server) => {
          const id = `pasted-server-${server.name}`
          const added = props.taken.has(server.name)
          const lineText = added
            ? t('追加済み')
            : 'url' in server && server.url
              ? t('URL · {line}', { line: pastedServerLine(server) })
              : t('コマンド · {line}', { line: pastedServerLine(server) })
          return (
            <li key={server.name} className="flex min-h-11 items-center gap-3 py-2">
              <input
                id={id}
                type="checkbox"
                className="size-4 shrink-0"
                checked={!added && props.checked.has(server.name)}
                disabled={added}
                onChange={(event) => props.onCheckedChange(server.name, event.target.checked)}
              />
              <label htmlFor={id} className="flex min-w-0 flex-1 items-baseline gap-3">
                <span className="max-w-[45%] shrink-0 truncate text-sm font-medium" title={server.name}>
                  {server.name}
                </span>
                <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground" title={lineText}>
                  {lineText}
                </span>
              </label>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

// ------------------------------------------------------------ the dialog

export function BotToolEditorDialog(props: {
  open: boolean
  onOpenChange: (open: boolean) => void
  botName: string
  servers: McpServerConfig[]
  /** The server being edited; null when adding. */
  savedName: string | null
  onCommit: (servers: McpServerConfig[]) => void
}): React.JSX.Element {
  const saved = props.savedName
    ? (props.servers.find((server) => server.name === props.savedName) ?? null)
    : null
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent surface="security" scrollable className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{saved ? t('ツールを編集') : t('ツールを追加')}</DialogTitle>
          <DialogDescription>
            {t('{name} だけが、自分のツールに加えてこれを使えます。', { name: props.botName })}
          </DialogDescription>
        </DialogHeader>
        {props.open ? (
          <BotToolEditorForm
            key={props.savedName ?? 'new'}
            servers={props.servers}
            saved={saved}
            onCancel={() => props.onOpenChange(false)}
            onCommit={(servers) => {
              props.onCommit(servers)
              props.onOpenChange(false)
            }}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

function BotToolEditorForm(props: {
  servers: McpServerConfig[]
  saved: McpServerConfig | null
  onCancel: () => void
  onCommit: (servers: McpServerConfig[]) => void
}): React.JSX.Element {
  const { saved } = props
  const [draft, setDraft] = useState<BotToolDraft>(() =>
    saved ? draftFromMcpServer(saved) : emptyBotToolDraft()
  )
  const [source, setSource] = useState('')
  const [manual, setManual] = useState(Boolean(saved))
  const [touched, setTouched] = useState(false)
  const [pending, setPending] = useState(false)
  const [expanded, setExpanded] = useState(Boolean(saved))
  const [found, setFound] = useState<McpServerConfig[] | null>(null)
  const [checked, setChecked] = useState<ReadonlySet<string>>(new Set())
  const parseSeq = useRef(0)

  const taken = new Set(
    props.servers.filter((server) => server.name !== saved?.name).map((server) => server.name)
  )
  const picked = found?.filter((server) => checked.has(server.name) && !taken.has(server.name)) ?? []
  const many = found !== null
  const collision = !many && taken.has(draft.name)
  const errorKey = many
    ? picked.length === 0
      ? ('noneChecked' as const)
      : null
    : botToolDraftErrorKey(draft)
  const hasDraftContent = Boolean(
    draft.name || draft.url || draft.command || draft.headers.length > 0 || draft.env.length > 0
  )
  const showInvalid = Boolean(errorKey) && errorKey !== 'noneChecked' && (touched || hasDraftContent)

  const apply = (text: string): void => {
    setPending(false)
    setManual(false)
    setFound(null)
    const seq = ++parseSeq.current
    void window.manta.parseMcpPaste(text).then((servers) => {
      if (seq !== parseSeq.current) return
      const parsed = servers as McpServerConfig[]
      if (parsed.length > 1) {
        setFound(parsed)
        setChecked(new Set(parsed.map((server) => server.name)))
        setDraft(emptyBotToolDraft())
      } else {
        const nextDraft = parsed[0] ? draftFromMcpServer(parsed[0]) : emptyBotToolDraft()
        setDraft(nextDraft)
        if (parsed[0] && botToolDraftErrorKey(nextDraft)) {
          setExpanded(true)
          setTouched(true)
        }
      }
    })
  }
  const changeSource = (text: string): void => {
    setSource(text)
    if (manual) {
      setPending(true)
    } else {
      apply(text)
    }
  }
  const submitDisabled =
    pending || collision || (many ? picked.length === 0 : Boolean(errorKey))
  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault()
        if (submitDisabled) {
          setTouched(true)
          return
        }
        if (many && found) {
          props.onCommit([
            ...props.servers,
            ...picked.map((server) => mcpServerFromDraft(draftFromMcpServer(server)) as McpServerConfig)
          ])
          return
        }
        const server = mcpServerFromDraft(draft) as McpServerConfig
        props.onCommit(
          saved
            ? props.servers.map((entry) => (entry.name === saved.name ? server : entry))
            : [...props.servers, server]
        )
      }}
    >
      <div className="space-y-4">
        {!saved ? (
          <div className="space-y-2">
            <Label htmlFor="bot-tool-source">{t('サーバーの URL または起動コマンド')}</Label>
            <Input
              id="bot-tool-source"
              autoFocus
              value={source}
              placeholder={t('https://… または npx …')}
              onChange={(event) => changeSource(event.target.value)}
            />
            <p hidden={many} className="text-xs text-muted-foreground">
              {t('サーバーの URL や起動コマンドを貼り付けるか、下の詳細を自分で入力してください。')}
            </p>
          </div>
        ) : null}
        {many && found ? (
          <BotToolPastedServers
            servers={found}
            checked={checked}
            taken={taken}
            onCheckedChange={(name, on) =>
              setChecked((current) => {
                const next = new Set(current)
                if (on) next.add(name)
                else next.delete(name)
                return next
              })
            }
          />
        ) : null}
        {pending ? (
          <div className="space-y-2 rounded-md border border-border p-3" role="status">
            <p className="text-sm">
              {t('詳細を編集済みです。この貼り付けを適用すると、その編集は置き換わります。')}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button type="button" size="sm" variant="secondary" onClick={() => apply(source)}>
                {t('この貼り付けを使う')}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => {
                  setPending(false)
                  setSource('')
                  setExpanded(true)
                }}
              >
                {t('詳細を保持する')}
              </Button>
            </div>
          </div>
        ) : null}
        <div className="!mb-2" hidden={many}>
          <Button
            type="button"
            variant="disclosure"
            size="sm"
            aria-expanded={expanded}
            aria-controls="bot-tool-details"
            onClick={() => setExpanded(!expanded)}
            className="-ml-2"
          >
            {t('詳細を編集')}
            <ChevronDown className={cn('size-4 transition-transform', expanded && 'rotate-180')} />
          </Button>
        </div>
        {expanded && !many ? (
          <div id="bot-tool-details">
            <BotToolDetailsFields
              draft={draft}
              focusName={Boolean(saved)}
              onChange={(next) => {
                setDraft(next)
                setManual(true)
                setTouched(true)
                if (!pending) setSource('')
              }}
            />
          </div>
        ) : null}
        {collision ? (
          <div className="space-y-2" role="alert">
            <p className="text-xs text-destructive">
              {t('「{name}」という名前のツールは既にあります。別の名前を選んでください。', {
                name: draft.name
              })}
            </p>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => {
                setDraft({ ...draft, name: freeBotToolName(draft.name, taken) })
                setManual(true)
                setTouched(true)
                setExpanded(true)
              }}
            >
              {t('「{name}」を使う', { name: freeBotToolName(draft.name, taken) })}
            </Button>
          </div>
        ) : null}
        {errorKey === 'noneChecked' ? (
          <p className="text-xs text-destructive" role="alert">
            {t('追加するサーバーにチェックを入れてください。')}
          </p>
        ) : showInvalid && errorKey ? (
          <p className="text-xs text-destructive" role="alert">
            {draftErrorText(errorKey)}
          </p>
        ) : null}
        {draft.mode === 'command' && !many ? (
          <p className="text-xs text-muted-foreground">
            {t('コマンドはこの Bot のセッション開始時に、そのホームフォルダで実行されます。信頼できるソフトウェアだけを追加してください。')}
          </p>
        ) : null}
      </div>
      <div className="flex justify-end gap-2 border-t border-border pt-3">
        <Button type="button" variant="ghost" size="sm" onClick={props.onCancel}>
          {t('キャンセル')}
        </Button>
        <Button type="submit" size="sm" disabled={submitDisabled}>
          {saved
            ? t('変更を保存')
            : many
              ? t('{count} 件のサーバーを追加', { count: picked.length })
              : t('追加')}
        </Button>
      </div>
    </form>
  )
}
