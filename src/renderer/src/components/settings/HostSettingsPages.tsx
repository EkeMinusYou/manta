import { useCallback, useEffect, useState } from 'react'
import { Download, Plus, Upload, Volume2 } from 'lucide-react'
import { toast } from 'sonner'
import type { UpdateSnapshot } from '@shared/update-status'
import { workerLimitBounds } from '@shared/worker-limits'
import { Button } from '@renderer/components/ui/button'
import { BotToolEditorDialog } from '@renderer/components/BotToolEditor'
import { Input } from '@renderer/components/ui/input'
import { NumberField } from '@renderer/components/ui/number-field'
import { SettingsSearchableSelect } from '@renderer/components/ui/settings-searchable-select'
import { Slider } from '@renderer/components/ui/slider'
import { UPDATE_DELAY_DAY_OPTIONS, normalizeUpdateDelayDays } from '@shared/update-delay'
import {
  useDebouncedSettingsTextDraft,
  type DebouncedSettingsTextDraft
} from '@renderer/components/ui/use-debounced-settings-text-draft'
import { Textarea } from '@renderer/components/ui/textarea'
import { Switch } from '@renderer/components/ui/switch'
import { t as translate } from '@renderer/lib/i18n'
import type {
  AgentKind,
  BotSummary,
  HostMcpServer,
  McpServerConfig,
  OrchestrationSettings,
  CliUpdateStatus,
  CliUpdateRunResult,
  HostIntegration,
  ChatBehaviorSettings,
  GlobalNotificationSettings,
  PromptCacheSettings,
  ProxySettings,
  WorkerCleanupActivity,
  WorktreeCleanupReport
} from '@renderer/types'
import { formatDateTime } from '@renderer/lib/format-datetime'
import { agentLabel, AGENT_KINDS } from '@renderer/lib/agent-permissions'
import { AgentHostSettingsBlock } from '@renderer/components/settings/BotSettingsPages'
import {
  FormSelect,
  SettingsSection,
  SettingsGroup,
  SettingsRow
} from '@renderer/components/settings/SettingsPrimitives'

/**
 * The ホスト settings page (batch L, F4/F5): keep-awake mode, and the
 * agent CLIs' update state with their real update actions. Orca
 * surfaces both under its host settings; the update run goes through
 * each CLI's own update verb in main.
 */
const DISMISSED_UPDATE_KEY = 'manta.updates.dismissedVersion'

/**
 * The app-update surface (batch AI, D3 — Orca's UpdateCard shape at
 * Manta's scale): a dismissible card, bottom-left, that appears
 * when a new version is available or downloaded. Dismissal is per
 * version (Orca's dismissedUpdateVersion). Installing is the
 * owner's click only — the card never restarts the app by itself.
 */
export function AppUpdateCard(): React.JSX.Element | null {
  const [snapshot, setSnapshot] = useState<UpdateSnapshot | null>(null)
  const [dismissed, setDismissed] = useState<string | null>(() => {
    try {
      return window.localStorage.getItem(DISMISSED_UPDATE_KEY)
    } catch {
      return null
    }
  })
  useEffect(() => {
    void window.manta
      .getUpdateStatus()
      .then(setSnapshot)
      .catch(() => undefined)
    return window.manta.onUpdateStatus(setSnapshot)
  }, [])
  const status = snapshot?.status
  if (!snapshot?.supported || !status) {
    return null
  }
  if (status.state !== 'available' && status.state !== 'downloading' && status.state !== 'downloaded') {
    return null
  }
  if (dismissed === status.version) {
    return null
  }
  const dismiss = (): void => {
    setDismissed(status.version)
    try {
      window.localStorage.setItem(DISMISSED_UPDATE_KEY, status.version)
    } catch {
      // Dismissal is a nicety; a storage failure just shows the card again.
    }
  }
  return (
    <div className="update-card fixed bottom-14 left-3 z-50 w-80 rounded-xl border border-floating-border bg-floating-surface p-3.5 shadow-[0_16px_36px_rgba(0,0,0,0.24)] backdrop-blur-2xl">
      <div className="flex items-start gap-2">
        <Download className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-medium text-foreground">
            {status.state === 'downloaded'
              ? translate('Manta {version} の準備ができました。再起動してインストールします。', {
                  version: status.version
                })
              : status.state === 'downloading'
                ? translate('Manta {version} をダウンロード中… {percent}%', {
                    version: status.version,
                    percent: status.percent
                  })
                : translate('Manta {version} が利用可能です', { version: status.version })}
          </p>
          <div className="mt-2 flex items-center gap-2">
            {status.state === 'downloaded' && (
              <Button
                size="xs"
                onClick={() => void window.manta.installAppUpdate()}
              >
                {translate('再起動してインストール')}</Button>
            )}
            <Button size="xs" variant="ghost" onClick={dismiss}>
              {translate('あとで')}</Button>
          </div>
        </div>
      </div>
    </div>
  )
}

/**
 * The Settings → Manta について updates group (batch AI, D3):
 * current version, live status, a manual check, and the install
 * action once a download is waiting. Mirrors the card's state —
 * both read the same main-owned snapshot.
 */
export function AppUpdateSettingsGroup(): React.JSX.Element {
  const [snapshot, setSnapshot] = useState<UpdateSnapshot | null>(null)
  const [delayDays, setDelayDays] = useState(0)
  useEffect(() => {
    void window.manta
      .getUpdateStatus()
      .then(setSnapshot)
      .catch(() => undefined)
    return window.manta.onUpdateStatus(setSnapshot)
  }, [])
  useEffect(() => {
    void window.manta
      .getUpdateDelayDays()
      .then((days) => setDelayDays(normalizeUpdateDelayDays(days)))
      .catch(() => undefined)
  }, [])
  // Orca's UpdateDelaySetting: the option list is the shared
  // constant, with an off-list current value injected and sorted
  // in; 0 reads "No delay" and the rest are Intl-formatted day
  // units, so no per-locale catalog entries are needed.
  const delayOptions = UPDATE_DELAY_DAY_OPTIONS.includes(delayDays)
    ? [...UPDATE_DELAY_DAY_OPTIONS]
    : [...UPDATE_DELAY_DAY_OPTIONS, delayDays].sort((a, b) => a - b)
  const formatDelayDays = (days: number): string =>
    days === 0
      ? translate('遅延なし')
      : new Intl.NumberFormat(undefined, {
          style: 'unit',
          unit: 'day',
          unitDisplay: 'long'
        }).format(days)
  const status = snapshot?.status
  const statusText = !snapshot?.supported
    ? translate('このビルドではアップデートは有効ではありません')
    : !status || status.state === 'idle'
      ? translate('最新の状態です')
      : status.state === 'checking'
        ? translate('確認中…')
        : status.state === 'available'
          ? translate('Manta {version} が利用可能です', { version: status.version })
          : status.state === 'downloading'
            ? translate('Manta {version} をダウンロード中… {percent}%', {
                version: status.version,
                percent: status.percent
              })
            : status.state === 'downloaded'
              ? translate('Manta {version} の準備ができました。再起動してインストールします。', {
                  version: status.version
                })
              : status.state === 'not-available'
                ? translate('最新の状態です')
                : translate('アップデートを確認できませんでした')
  return (
    <SettingsGroup
      title={translate('アップデート')}
      description={translate('新しいバージョンは自動で確認され、ダウンロードされます。インストールは再起動が必要で、あなたの操作でのみ行われます。')}
    >
      <SettingsRow label={translate('現在のバージョン')} description={statusText}>
        <span className="flex items-center gap-2">
          <span className="text-[13px] text-muted-foreground">{window.manta.version}</span>
          {status?.state === 'downloaded' ? (
            <Button size="xs" onClick={() => void window.manta.installAppUpdate()}>
              {translate('再起動してインストール')}</Button>
          ) : (
            <Button
              size="xs"
              variant="secondary"
              disabled={!snapshot?.supported || status?.state === 'checking'}
              onClick={() => void window.manta.checkForAppUpdate().then(setSnapshot)}
            >
              {translate('アップデートを確認')}</Button>
          )}
        </span>
      </SettingsRow>
      <SettingsRow
        label={translate('アップデートの遅延')}
        description={translate('リリースが公開されてから、アップデートを提示するまで待つ日数です')}
      >
        <FormSelect
          className="w-44"
          value={String(delayDays)}
          onValueChange={(value) => {
            const next = Number(value)
            setDelayDays(next)
            void window.manta.setUpdateDelayDays(next).then(setDelayDays)
          }}
          options={delayOptions.map((days) => ({
            value: String(days),
            label: formatDelayDays(days)
          }))}
        />
      </SettingsRow>
    </SettingsGroup>
  )
}

export function HostIntegrationPage(): React.JSX.Element {
  const [integration, setIntegration] = useState<HostIntegration | null>(null)
  const [updates, setUpdates] = useState<CliUpdateStatus[] | null>(null)
  const [running, setRunning] = useState<AgentKind | null>(null)
  const [results, setResults] = useState<Partial<Record<AgentKind, CliUpdateRunResult>>>(
    {}
  )

  const loadUpdates = useCallback(async (): Promise<void> => {
    const statuses = await window.manta.checkCliUpdates()
    setUpdates(statuses)
  }, [])

  useEffect(() => {
    void window.manta
      .getHostIntegration()
      .then(setIntegration)
      .catch(() => undefined)
    void loadUpdates().catch(() => undefined)
  }, [loadUpdates])

  const runUpdate = async (kind: AgentKind): Promise<void> => {
    setRunning(kind)
    try {
      const result = await window.manta.runCliUpdate(kind)
      setResults((prev) => ({ ...prev, [kind]: result }))
      await loadUpdates()
    } finally {
      setRunning(null)
    }
  }

  return (
    <SettingsSection
      title={translate('この Mac')}
      description={translate('この Mac で Manta がどう動くかの設定です。Bot の到達可能性はこの Mac が起きているかどうかにかかっています。')}
    >
      <SettingsGroup title={translate('スリープ')} description={translate('エージェントが作業している間、Mac を起こし続けます。')}>
        <SettingsRow
          label={translate('スリープ防止')}
          description={
            integration?.keepAwakeActive ? translate('現在スリープを防止しています') : translate('現在は防止していません')
          }
        >
          <FormSelect
            className="w-52"
            value={integration?.computerAwakeMode ?? 'off'}
            onValueChange={(value) => {
              void window.manta
                .setComputerAwakeMode(value as HostIntegration['computerAwakeMode'])
                .then(setIntegration)
                .catch(() => undefined)
            }}
            options={[
              { value: 'off', label: translate('しない') },
              { value: 'auto', label: translate('エージェントの作業中だけ') },
              { value: 'on', label: translate('常に（アプリ起動中）') }
            ]}
          />
        </SettingsRow>
      </SettingsGroup>
      <SettingsGroup
        title={translate('エージェント CLI の更新')}
        description={translate('各 CLI の最新リリースを確認し、更新はその CLI 自身の更新手順で実行します。')}
      >
        <SettingsRow label={translate('更新を確認する')}>
          <Switch
            checked={integration?.cliUpdateChecks ?? true}
            onCheckedChange={(checked) => {
              void window.manta
                .setCliUpdateChecks(checked)
                .then((next) => {
                  setIntegration(next)
                  if (checked) void loadUpdates().catch(() => undefined)
                  else setUpdates([])
                })
                .catch(() => undefined)
            }}
            aria-label={translate('更新を確認する')}
          />
        </SettingsRow>
        {(updates ?? []).map((status) => {
          const result = results[status.kind]
          return (
            <SettingsRow
              key={status.kind}
              label={agentLabel(status.kind)}
              description={
                status.installed
                  ? translate('インストール済み {installed}{value}{value2}', { installed: status.installed, value: status.latest ? translate(' · 最新 {latest}', { latest: status.latest }) : '', value2: result ? ` · ${result.ok ? translate('更新しました（{version}）', { version: result.version ?? '' }) : result.output}` : '' })
                  : translate('この Mac では見つかりません')
              }
            >
              {status.updateAvailable && status.plan?.runnable && (
                <Button
                  size="xs"
                  variant="secondary"
                  disabled={running !== null}
                  onClick={() => void runUpdate(status.kind)}
                >
                  {running === status.kind ? translate('更新中…') : translate('更新する')}
                </Button>
              )}
              {status.updateAvailable && status.plan && !status.plan.runnable && (
                <span className="font-mono text-xs text-muted-foreground">
                  {status.plan.command}
                </span>
              )}
            </SettingsRow>
          )
        })}
        {updates !== null && updates.length === 0 && (
          <p className="text-xs text-muted-foreground">
            {translate('更新の確認がオフになっています。')}</p>
        )}
      </SettingsGroup>
      <SettingsGroup
        title={translate('エージェントの既定')}
        description={translate('プロバイダごとの CLI の上書き、既定の引数と環境変数、無効化です。セッション・ワーカー・モデル確認・ログインのすべての起動に適用されます。')}
      >
        <AgentHostSettingsBlock kind="claude-code" />
        <AgentHostSettingsBlock kind="codex" />
        <AgentHostSettingsBlock kind="antigravity" />
        <AgentHostSettingsBlock kind="opencode-go" />
      </SettingsGroup>
      <BotsMasterGroup />
      <ProxySettingsGroup />
    </SettingsSection>
  )
}

/**
 * The Bots master rows on the host page (batch R): the whole-app
 * switch that stands every bot down, the default agent for new
 * bots, and the host default for the idle stop (each bot can
 * override it in its own settings).
 */
function BotsMasterGroup(): React.JSX.Element {
  const [botsEnabled, setBotsEnabledState] = useState<boolean | null>(null)
  const [defaultAgent, setDefaultAgentState] = useState<string>('claude-code')
  const [idleDefault, setIdleDefaultState] = useState<number | null>(null)
  useEffect(() => {
    void window.manta.getBotsEnabled().then(setBotsEnabledState).catch(() => undefined)
    void window.manta
      .getDefaultAgent()
      .then((value) => setDefaultAgentState(value ?? 'claude-code'))
      .catch(() => undefined)
    void window.manta.getIdleStopMinutes().then(setIdleDefaultState).catch(() => undefined)
  }, [])
  return (
    <SettingsGroup
      title={translate('ボット全体')}
      description={translate('すべての Bot に効く開閉と既定値です。')}
    >
      <SettingsRow
        label={translate('ボットを有効にする')}
        description={translate('オフにすると、すべての Bot の会話・ワーカー・スケジュールが止まります（データは残ります）')}
      >
        <Switch
          checked={botsEnabled ?? true}
          onCheckedChange={(checked) => {
            setBotsEnabledState(checked)
            void window.manta.setBotsEnabled(checked).then(setBotsEnabledState)
          }}
          aria-label={translate('ボットを有効にする')}
        />
      </SettingsRow>
      <SettingsRow
        label={translate('新規ボットの既定のエージェント')}
        description={translate('Bot の追加画面で最初に選ばれるエージェントです')}
      >
        <FormSelect
          className="w-44"
          value={defaultAgent}
          onValueChange={(value) => {
            setDefaultAgentState(value)
            void window.manta.setDefaultAgent(value as AgentKind)
          }}
          options={AGENT_KINDS.map((kind) => ({
            value: kind,
            label: agentLabel(kind)
          }))}
        />
      </SettingsRow>
      <SettingsRow
        label={translate('アイドル時の自動停止（既定）')}
        description={translate('操作のないセッションを自動で止めるまでの時間です。Bot ごとに上書きできます。実行中のターンは止めません')}
      >
        <FormSelect
          className="w-44"
          value={String(idleDefault ?? 30)}
          onValueChange={(value) => {
            const minutes = Number(value)
            setIdleDefaultState(minutes)
            void window.manta.setIdleStopMinutes(minutes)
          }}
          options={[
            { value: '0', label: translate('しない') },
            { value: '15', label: translate('15分') },
            { value: '30', label: translate('30分') },
            { value: '60', label: translate('1時間') },
            { value: '120', label: translate('2時間') },
            { value: '240', label: translate('4時間') }
          ]}
        />
      </SettingsRow>
    </SettingsGroup>
  )
}

/**
 * The connection rows on the host page (batch R; Orca's §21):
 * the HTTP proxy the agent processes inherit, and the HTTP/1.1
 * compatibility mode for networks whose HTTP/2 path misbehaves.
 */
/**
 * One proxy text field (batch BN-1): the debounced settings draft
 * grammar — commits 700ms after typing stops or on blur, through
 * the same setProxySettings call the Save button used; there is no
 * Save button anymore (Orca's settings text fields have none).
 */
function ProxyTextField(props: {
  label: string
  description: string
  value: string
  placeholder: string
  commit: (next: string) => void
}): React.JSX.Element {
  const draft: DebouncedSettingsTextDraft = useDebouncedSettingsTextDraft({
    value: props.value,
    commit: props.commit
  })
  return (
    <SettingsRow label={props.label} description={props.description}>
      <Input
        className="w-64"
        value={draft.value}
        onChange={(e) => draft.onChange(e.target.value)}
        onBlur={draft.onBlur}
        placeholder={props.placeholder}
      />
    </SettingsRow>
  )
}

function ProxySettingsGroup(): React.JSX.Element {
  const [proxy, setProxyState] = useState<ProxySettings | null>(null)
  const [http1, setHttp1] = useState(false)
  useEffect(() => {
    void window.manta.getProxySettings().then(setProxyState).catch(() => undefined)
    void window.manta.getHttp1Compatibility().then(setHttp1).catch(() => undefined)
  }, [])
  return (
    <SettingsGroup
      title={translate('接続')}
      description={translate('エージェントのプロセスが使うネットワーク設定です。')}
    >
      <ProxyTextField
        label={translate('HTTP プロキシ')}
        description={translate('http_proxy / https_proxy として渡されます（空欄 = なし）')}
        value={proxy?.url ?? ''}
        placeholder="http://proxy.example:8080"
        commit={(next) =>
          void window.manta.setProxySettings({ url: next.trim() }).then(setProxyState)
        }
      />
      <ProxyTextField
        label={translate('プロキシを使わないホスト')}
        description={translate('no_proxy として渡されます（カンマ区切り）')}
        value={proxy?.bypass ?? ''}
        placeholder="localhost, 127.0.0.1"
        commit={(next) =>
          void window.manta.setProxySettings({ bypass: next.trim() }).then(setProxyState)
        }
      />
      <SettingsRow
        label={translate('HTTP/1.1 互換モード')}
        description={translate('HTTP/2 を無効にします。変更はアプリの再起動後に効きます')}
      >
        <Switch
          checked={http1}
          onCheckedChange={(checked) => {
            setHttp1(checked)
            void window.manta.setHttp1Compatibility(checked)
          }}
          aria-label={translate('HTTP/1.1 互換モード')}
        />
      </SettingsRow>
    </SettingsGroup>
  )
}

/**
 * The MCP server list editor shared by the host's MCP page and a
 * bot's Tools group (batch K, G11): rows with a remove button, and a
 * paste-any-format add (Orca's custom-server paste — URL, command
 * line, mcpServers JSON, `claude mcp add …`) that lists what it
 * found before adding.
 */
export function McpServersEditor(props: {
  botName: string
  servers: McpServerConfig[]
  onChange: (servers: McpServerConfig[]) => void
}): React.JSX.Element {
  // Batch BN-4: the rows edit through the full tool editor dialog
  // (Orca's BotToolEditor grammar); the old paste box + two-field
  // quick add are gone — the dialog's source field IS the paste
  // entry, with the multi-server checkbox list for big pastes.
  const [adding, setAdding] = useState(false)
  const [editingName, setEditingName] = useState<string | null>(null)
  return (
    <div className="flex flex-col gap-2">
      {props.servers.map((server) => (
        <SettingsRow
          key={server.name}
          label={server.name}
          description={
            'url' in server
              ? server.url
              : [server.command, ...server.args].join(' ')
          }
        >
          <Button
            size="xs"
            variant="ghost"
            onClick={() => setEditingName(server.name)}
          >
            {translate('編集')}</Button>
          <Button
            size="xs"
            variant="ghost"
            className="text-muted-foreground"
            onClick={() =>
              props.onChange(props.servers.filter((entry) => entry.name !== server.name))
            }
          >
            {translate('削除')}</Button>
        </SettingsRow>
      ))}
      {props.servers.length === 0 && (
        <SettingsRow label={translate('MCP サーバー')} description={translate('まだ登録されていません')}>
          <span />
        </SettingsRow>
      )}
      <div className="px-3 py-1">
        <button
          type="button"
          onClick={() => setAdding(true)}
          className="flex w-full items-center gap-3 py-1.5 text-left outline-none"
        >
          <span className="flex size-8 shrink-0 items-center justify-center rounded-md border border-dashed border-muted-foreground/50 text-muted-foreground">
            <Plus className="size-4" />
          </span>
          <span className="text-sm font-medium">{translate('ツールを追加')}</span>
        </button>
      </div>
      <BotToolEditorDialog
        open={adding}
        onOpenChange={setAdding}
        botName={props.botName}
        servers={props.servers}
        savedName={null}
        onCommit={(servers) => props.onChange(servers as McpServerConfig[])}
      />
      <BotToolEditorDialog
        open={editingName !== null}
        onOpenChange={(open) => {
          if (!open) setEditingName(null)
        }}
        botName={props.botName}
        servers={props.servers}
        savedName={editingName}
        onCommit={(servers) => props.onChange(servers as McpServerConfig[])}
      />
    </div>
  )
}

/**
 * The host MCP registry page (batch K, G11): servers every bot may
 * opt into. Adding is the same paste-any-format flow as a bot's own
 * tools; the enabled switch is the host's master gate — a disabled
 * server is delivered to no bot.
 */
export function HostMcpPage(props: {
  servers: HostMcpServer[]
  onAdd: (config: McpServerConfig) => void
  onSetEnabled: (id: string, enabled: boolean) => void
  onRemove: (id: string) => void
}): React.JSX.Element {
  const [paste, setPaste] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [endpoint, setEndpoint] = useState('')
  const add = (config: McpServerConfig): void => {
    if (props.servers.some((entry) => entry.name === config.name)) {
      setError(translate('「{name}」は既にあります。', { name: config.name }))
      return
    }
    setError(null)
    props.onAdd(config)
  }
  return (
    <SettingsSection
      title={translate('MCP サーバー')}
      description={translate('ホストに登録した MCP サーバーです。Bot ごとに「ホストの MCP サーバーを使う」をオンにした Bot にだけ渡されます。ここで無効にすると、どの Bot にも渡されません。')}
    >
      <SettingsGroup
        title={translate('サーバー')}
        description={translate('登録済みのサーバー一覧です。有効・無効の切り替えと削除、新しいサーバーの追加はここで行います。')}
      >
        {props.servers.map((server) => (
          <SettingsRow
            key={server.id}
            label={server.name}
            description={
              'url' in server
                ? server.url
                : [server.command, ...server.args].join(' ')
            }
          >
            <span className="flex items-center gap-1.5">
              <Switch
                checked={server.enabled}
                onCheckedChange={(checked) =>
                  props.onSetEnabled(server.id, checked)
                }
                aria-label={translate('{name} を有効にする', { name: server.name })}
              />
              <Button
                size="xs"
                variant="ghost"
                className="text-muted-foreground"
                onClick={() => props.onRemove(server.id)}
              >
                {translate('削除')}</Button>
            </span>
          </SettingsRow>
        ))}
        {props.servers.length === 0 && (
          <SettingsRow label={translate('登録済みのサーバー')} description={translate('まだありません')}>
            <span />
          </SettingsRow>
        )}
        <div className="flex flex-col gap-1.5 px-3 py-1">
          <Textarea
            value={paste}
            onChange={(e) => setPaste(e.target.value)}
            placeholder={translate('貼り付けで追加：URL / コマンド行 / mcpServers JSON / claude mcp add …')}
            aria-label={translate('MCP サーバーを貼り付けで追加')}
            className="min-h-16 text-[13px]"
          />
          <div className="flex items-center gap-1.5">
            <Button
              size="xs"
              disabled={!paste.trim()}
              onClick={() => {
                void window.manta.parseMcpPaste(paste).then((found) => {
                  if (found.length === 0) {
                    setError(translate('読み取れる MCP サーバーがありませんでした。'))
                    return
                  }
                  setPaste('')
                  for (const config of found) add(config)
                })
              }}
            >
              {translate('貼り付けから追加')}</Button>
            {error && <span className="text-xs text-destructive">{error}</span>}
          </div>
          <div className="flex items-center gap-1.5">
            <Input
              className="h-7 w-36 text-[13px]"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={translate('名前')}
              aria-label={translate('MCP サーバー名')}
            />
            <Input
              className="h-7 flex-1 text-[13px]"
              value={endpoint}
              onChange={(e) => setEndpoint(e.target.value)}
              placeholder={translate('URL、またはコマンド（引数は空白区切り）')}
              aria-label={translate('MCP サーバーの URL またはコマンド')}
            />
            <Button
              size="xs"
              variant="outline"
              disabled={!name.trim() || !endpoint.trim()}
              onClick={() => {
                const value = endpoint.trim()
                add(
                  /^https?:\/\//.test(value)
                    ? { name: name.trim(), url: value }
                    : {
                        name: name.trim(),
                        command: value.split(/\s+/)[0]!,
                        args: value.split(/\s+/).slice(1)
                      }
                )
                setName('')
                setEndpoint('')
              }}
            >
              {translate('追加')}</Button>
          </div>
        </div>
      </SettingsGroup>
    </SettingsSection>
  )
}

/**
 * The host orchestration page (batch K, F2): the two host-wide
 * orchestration knobs — how deep worker nesting may go, and whether
 * a coordinator bot may answer its workers' parked approvals from
 * its chat (off by default; questions always stay with the owner).
 */
export function OrchestrationPage(props: {
  settings: OrchestrationSettings
  onChange: (settings: OrchestrationSettings) => void
}): React.JSX.Element {
  const { settings } = props
  return (
    <SettingsSection
      title={translate('ワーカー連携')}
      description={translate('ワーカーの階層と、調整役 Bot の権限に関するホスト全体の設定です（オーケストレーション設定）。')}
    >
      <SettingsGroup
        title={translate('ワーカー')}
        description={translate('ワーカーの階層の深さと、調整役 Bot がワーカーの承認に答えられる範囲を決めます。')}
      >
        <SettingsRow
          label={translate('ワーカーの最大の深さ')}
          description={translate('Bot ごとの指定がない場合の深さ（1〜8）。Bot 直下が1、ヘルパーが2です。')}
        >
          <NumberField
            value={settings.maxWorkerDepth}
            min={workerLimitBounds.maxWorkerDepth.min}
            max={workerLimitBounds.maxWorkerDepth.max}
            integer
            className="h-7 w-20 text-[13px]"
            aria-label={translate('ワーカーの最大の深さ')}
            onChange={(value) => props.onChange({ ...settings, maxWorkerDepth: value })}
          />
        </SettingsRow>
        <SettingsRow
          label={translate('調整役がワーカーの承認に答える')}
          description={translate('オンにすると、Bot が自分のワーカーのツール承認にチャットから答えられます。質問への回答は常にあなたのままです。')}
        >
          <Switch
            checked={settings.coordinatorApproveWorkerPrompts}
            onCheckedChange={(checked) =>
              props.onChange({
                ...settings,
                coordinatorApproveWorkerPrompts: checked
              })
            }
            aria-label={translate('調整役がワーカーの承認に答える')}
          />
        </SettingsRow>
      </SettingsGroup>
      <SettingsGroup
        title={translate('片付け')}
        description={translate('終わったワーカーのワークツリーを片付け、空いたワーカーを解放します。起動時の自動実行と同じ処理です。')}
      >
        <SettingsRow
          label={translate('空いたワーカーを自動で解放')}
          description={translate('タスクがすべて終わって待機しているワーカーを、片付けのタイミングで自動的に解放します。「開いたままにする」ワーカーは対象外です。')}
        >
          <Switch
            checked={settings.workerAutoReleaseEnabled}
            onCheckedChange={(checked) =>
              props.onChange({ ...settings, workerAutoReleaseEnabled: checked })
            }
            aria-label={translate('空いたワーカーを自動で解放')}
          />
        </SettingsRow>
        <SettingsRow
          label={translate('ワークツリーを自動で片付ける')}
          description={translate('ローカル main に統合済みと確認できた作業ツリー、失敗・キャンセルから24時間が過ぎて変更のない作業ツリー、実体の消えた Git 登録だけを、起動時と定期的に片付けます。紐付く案件がすべて完了した作業ツリーは、未統合の差分が残っていても削除されます（ブランチは残ります）。統合が確認できないもの・実行中・承認待ち・復旧対象は残します。')}
        >
          <Switch
            checked={settings.worktreeCleanupEnabled}
            onCheckedChange={(checked) =>
              props.onChange({ ...settings, worktreeCleanupEnabled: checked })
            }
            aria-label={translate('ワークツリーを自動で片付ける')}
          />
        </SettingsRow>
        <WorkerCleanupPanel />
      </SettingsGroup>
    </SettingsSection>
  )
}

/** On-disk size for the cleanup panel (binary units, one decimal). */
function formatCleanupBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  const units = ['KiB', 'MiB', 'GiB', 'TiB']
  let value = bytes
  let unit = 'B'
  for (const next of units) {
    if (value < 1024) break
    value /= 1024
    unit = next
  }
  return `${value.toFixed(1).replace(/\.0$/, '')} ${unit}`
}

/** The short verdict label for one cleanup reason code (issue #118). */
function cleanupReasonLabel(reason: WorktreeCleanupReport['rows'][number]['reason']): string {
  switch (reason) {
    case 'merged': return translate('ローカル main に統合済み')
    case 'items-completed': return translate('紐付く案件がすべて完了（未統合の差分も削除されます）')
    case 'items-open': return translate('紐付く案件が未完了')
    case 'items-unknown': return translate('案件の状態を確認できません')
    case 'expired-failed': return translate('失敗・キャンセルから24時間経過し変更なし')
    case 'broken-registration': return translate('実体の消えた Git 登録')
    case 'not-landed': return translate('ローカル main への統合が未確認')
    case 'dirty': return translate('未コミットの変更あり')
    case 'ignored-files': return translate('無視ファイルあり')
    case 'ambiguous': return translate('確認が曖昧')
    case 'git-unknown': return translate('作業ツリーの状態を確認できません')
    case 'unchanged': return translate('変更なし')
    case 'waiting-24h': return translate('24時間の経過待ち')
    case 'recently-active': return translate('最近まで使用中')
    case 'running': return translate('実行中')
    case 'waiting': return translate('送信・予約待ちあり')
    case 'approval-waiting': return translate('承認・回答待ち')
    case 'recovery': return translate('復旧対象')
    case 'keep-open': return translate('開いたまま')
    case 'paused': return translate('Bot 一時停止中')
    case 'shared': return translate('共有中')
    case 'locked': return translate('ロック中')
    case 'not-managed': return translate('Manta 管理外')
    case 'not-removable': return translate('メインの作業場所')
    case 'rules-off': return translate('自動片付けオフ')
    case 'delete-failed': return translate('削除に失敗し再試行できます')
  }
}

/**
 * The worker cleanup surface (batch R; Orca's §17 rows; report since
 * issue #118): run the sweep now, read the worktree usage and the
 * per-tree verdicts the same judgement produces (削除候補 with its
 * rule, 保持 with its protection/gap reason), and read what the
 * sweeps have done. Everything is derived in main; this panel only
 * reads and triggers.
 */
function WorkerCleanupPanel(): React.JSX.Element {
  const [activity, setActivity] = useState<WorkerCleanupActivity[] | null>(null)
  const [report, setReport] = useState<WorktreeCleanupReport | null>(null)
  const [running, setRunning] = useState(false)
  const load = useCallback(async (): Promise<void> => {
    const rows = await window.manta.listCleanupActivity()
    setActivity(rows)
    if (typeof window.manta.getWorktreeCleanupReport === 'function') {
      setReport(await window.manta.getWorktreeCleanupReport())
    }
  }, [])
  useEffect(() => {
    void load().catch(() => undefined)
  }, [load])
  const runNow = async (): Promise<void> => {
    setRunning(true)
    try {
      const rows = await window.manta.cleanupWorkersNow()
      setActivity(rows)
      if (typeof window.manta.getWorktreeCleanupReport === 'function') {
        setReport(await window.manta.getWorktreeCleanupReport())
      }
    } finally {
      setRunning(false)
    }
  }
  const outcomeLabel = (row: WorkerCleanupActivity): string =>
    row.outcome === 'cleaned'
      ? translate('ワークツリーを削除')
      : row.outcome === 'released'
        ? translate('ワーカーを解放')
        : translate('ワークツリーを保持{value}', { value: row.reason ? `（${row.reason}）` : '' })
  const reportRows = report?.rows ?? []
  return (
    <div className="flex flex-col gap-1.5 px-3 py-1">
      <div className="flex items-center gap-1.5">
        <Button size="xs" variant="secondary" disabled={running} onClick={() => void runNow()}>
          {running ? translate('片付け中…') : translate('今すぐ片付ける')}
        </Button>
        <span className="text-xs text-muted-foreground">
          {translate('終わったワーカーのワークツリーを片付けます（未コミットの変更があるものは残ります）。')}</span>
      </div>
      {report !== null && (
        <p className="text-xs text-muted-foreground">
          {translate('ワークツリーの使用容量：{size}（削除候補：{candidates}）', {
            size: formatCleanupBytes(report.totalBytes),
            candidates: formatCleanupBytes(report.candidateBytes)
          })}
        </p>
      )}
      {report !== null && reportRows.length === 0 && (
        <p className="text-xs text-muted-foreground">{translate('作業ツリーはまだありません。')}</p>
      )}
      {reportRows.slice(0, 30).map((row) => (
        <div
          key={`${row.botName}/${row.workerId}`}
          className="flex items-baseline gap-2 text-[13px]"
          title={row.workdir}
        >
          <span className="shrink-0 text-muted-foreground">
            {formatCleanupBytes(row.sizeBytes)}
          </span>
          <span className="min-w-0 truncate">
            {row.botName} / {row.workerName}{translate('：')}
            {row.action === 'delete'
              ? translate('削除候補（{reason}）', { reason: cleanupReasonLabel(row.reason) })
              : translate('保持（{reason}）', { reason: cleanupReasonLabel(row.reason) })}
          </span>
        </div>
      ))}
      {reportRows.length > 30 && (
        <p className="text-xs text-muted-foreground">
          {translate('ほか {count} 件', { count: String(reportRows.length - 30) })}
        </p>
      )}
      {activity !== null && activity.length === 0 && (
        <p className="text-xs text-muted-foreground">{translate('片付けの記録はまだありません。')}</p>
      )}
      {(activity ?? []).map((row, index) => (
        <div key={index} className="flex items-baseline gap-2 text-[13px]">
          <span className="shrink-0 text-muted-foreground">
            {formatDateTime(row.at)}
          </span>
          <span className="min-w-0 truncate">
            {row.botName} / {row.workerName}{translate('：')}{outcomeLabel(row)}
          </span>
        </div>
      ))}
    </div>
  )
}

/**
 * The diagnostics bundle row (batch R; Orca's §19): export a
 * redacted JSON snapshot — structure and counts only, no message
 * text, no credential values, environment exported as key names —
 * and show where it landed.
 */
export function DiagnosticsExportRow(): React.JSX.Element {
  const [path, setPath] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  return (
    <SettingsRow
      label={translate('診断バンドル')}
      description={
        path
          ? translate('書き出しました：{path}', { path: path })
          : translate('設定と件数のスナップショットを JSON で書き出します（会話の本文や認証情報は含みません）')
      }
    >
      <Button
        size="xs"
        variant="secondary"
        disabled={busy}
        onClick={() => {
          setBusy(true)
          void window.manta
            .exportDiagnostics()
            .then((written) => setPath(written))
            .catch(() => undefined)
            .finally(() => setBusy(false))
        }}
      >
        {busy ? translate('書き出し中…') : translate('診断バンドルを書き出す')}
      </Button>
    </SettingsRow>
  )
}

/**
 * The global notifications pane (batch R; Orca's §11): the master
 * switch, focus suppression, the sound, the Dock badge, a test
 * notification, and the per-bot mute list (the muted-sources half
 * of Orca's pane — the same record flag the sidebar row menu sets).
 */
export function NotificationsPage(props: {
  bots: BotSummary[]
  onToggleMuted: (botName: string, muted: boolean) => void
}): React.JSX.Element {
  const [settings, setSettings] = useState<GlobalNotificationSettings | null>(null)
  const [volumeDraft, setVolumeDraft] = useState<number | null>(null)
  const [pickingSound, setPickingSound] = useState(false)
  useEffect(() => {
    void window.manta
      .getNotificationSettings()
      .then(setSettings)
      .catch(() => undefined)
  }, [])
  const patch = async (next: Partial<GlobalNotificationSettings>): Promise<void> => {
    setSettings(await window.manta.setNotificationSettings(next))
  }
  /**
   * Orca's NotificationSoundSection flow (batch BN-2): picking a
   * sound previews it, and the custom file is chosen through the
   * OS picker — its path is never typed. The preview plays the
   * settings as just stored, at the stored volume; the OS default
   * and silence have no preview (Orca's player never plays its
   * 'system' row either).
   */
  const previewSound = async (): Promise<void> => {
    const played = await window.manta.previewNotificationSound().catch(() => false)
    if (!played) {
      toast.error(translate('通知音を再生できませんでした'))
    }
  }
  const chooseCustomSound = async (): Promise<void> => {
    setPickingSound(true)
    try {
      const path = await window.manta.pickSoundFile()
      if (path) {
        await patch({ customSoundPath: path })
        await previewSound()
      }
    } finally {
      setPickingSound(false)
    }
  }
  const pickSound = async (value: string): Promise<void> => {
    // Picking a named sound is also how the owner leaves a custom
    // file behind: the pick clears the override (allowReselect
    // makes re-picking the current sound fire too).
    await patch({
      soundId: value,
      ...(settings?.customSoundPath ? { customSoundPath: null } : {})
    })
    if (value !== 'default' && value !== 'none') {
      await previewSound()
    }
  }
  const soundVolume = volumeDraft ?? settings?.soundVolume ?? 100
  const volumeVisible =
    settings !== null &&
    (settings.customSoundPath !== null ||
      (settings.soundId !== 'default' && settings.soundId !== 'none'))
  return (
    <SettingsSection
      title={translate('通知')}
      description={translate('Bot からの通知の届き方です。Bot ごとの通知の種類は各 Bot の設定で、ここは全体の開閉と音、バッジを決めます。')}
    >
      <SettingsGroup title={translate('全体')} description={translate('すべての Bot の通知に効く開閉です。')}>
        <SettingsRow label={translate('通知')} description={translate('オフにすると、どの Bot の通知も届きません')}>
          <Switch
            checked={settings?.master ?? true}
            onCheckedChange={(checked) => void patch({ master: checked })}
            aria-label={translate('通知')}
          />
        </SettingsRow>
        <SettingsRow
          label={translate('アプリが前面の間は通知しない')}
          description={translate('Manta を見ている間は、通知を出さずにアプリ内の表示に任せます')}
        >
          <Switch
            checked={settings?.suppressWhenFocused ?? false}
            onCheckedChange={(checked) => void patch({ suppressWhenFocused: checked })}
            aria-label={translate('アプリが前面の間は通知しない')}
          />
        </SettingsRow>
        <SettingsRow label={translate('Dock バッジ')} description={translate('対応待ちの Bot の数を Dock に出します')}>
          <Switch
            checked={settings?.dockBadge ?? true}
            onCheckedChange={(checked) => void patch({ dockBadge: checked })}
            aria-label={translate('Dock バッジ')}
          />
        </SettingsRow>
        <SettingsRow label={translate('テスト通知')} description={translate('今の設定で1件送って、届き方を確認します')}>
          <Button
            size="xs"
            variant="secondary"
            onClick={() => void window.manta.sendTestNotification()}
          >
            {translate('テスト通知を送る')}</Button>
        </SettingsRow>
      </SettingsGroup>
      <SettingsGroup title={translate('音')} description={translate('通知の音です。カスタムの音ファイルを指定すると、名前の選択より優先されます。')}>
        <SettingsRow label={translate('通知音')}>
          <SettingsSearchableSelect
            ariaLabel={translate('通知音')}
            value={settings?.soundId ?? 'default'}
            onValueChange={(value) => void pickSound(value)}
            searchPlaceholder={translate('検索…')}
            allowReselect
            disabled={pickingSound}
            groups={[
              {
                key: 'sounds',
                options: [
                  { value: 'default', label: translate('既定') },
                  { value: 'none', label: translate('なし') },
                  ...[
                    'Basso',
                    'Blow',
                    'Bottle',
                    'Frog',
                    'Funk',
                    'Glass',
                    'Hero',
                    'Morse',
                    'Ping',
                    'Pop',
                    'Purr',
                    'Sosumi',
                    'Submarine',
                    'Tink'
                  ].map((name) => ({ value: name, label: name }))
                ]
              }
            ]}
            actions={[
              {
                key: 'choose-custom-sound',
                label: settings?.customSoundPath
                  ? translate('カスタムの音ファイルを変更')
                  : translate('カスタムの音ファイルを選ぶ'),
                icon: <Upload className="size-4" />,
                onSelect: () => void chooseCustomSound()
              }
            ]}
            navigableActions
          />
        </SettingsRow>
        {settings?.customSoundPath ? (
          <p
            className="truncate px-3 font-mono text-[11px] text-muted-foreground"
            title={settings.customSoundPath}
          >
            {translate('カスタム')}: {settings.customSoundPath}
          </p>
        ) : null}
        {volumeVisible ? (
          <SettingsRow label={translate('音量')} description={translate('通知音の音量です')}>
            <div className="flex items-center gap-3">
              <Volume2 className="size-4 text-muted-foreground" />
              <Slider
                value={[soundVolume]}
                min={0}
                max={100}
                step={5}
                onValueChange={([value]) => {
                  if (value !== undefined) setVolumeDraft(value)
                }}
                onValueCommit={([value]) => {
                  setVolumeDraft(null)
                  if (value !== undefined) void patch({ soundVolume: value })
                }}
                className="w-44"
                aria-label={translate('通知音の音量')}
              />
              <span className="w-10 text-right font-mono text-xs tabular-nums text-muted-foreground">
                {soundVolume}%
              </span>
            </div>
          </SettingsRow>
        ) : null}
      </SettingsGroup>
      <SettingsGroup
        title={translate('ボットごとのミュート')}
        description={translate('ミュートした Bot は、種類ごとの設定にかかわらず通知しません。サイドバーの行メニューと同じ設定です。')}
      >
        {props.bots.map((bot) => (
          <SettingsRow
            key={bot.name}
            label={bot.name}
            description={bot.notificationsMuted ? translate('ミュート中') : translate('通知します')}
          >
            <Switch
              checked={!bot.notificationsMuted}
              onCheckedChange={(checked) => props.onToggleMuted(bot.name, !checked)}
              aria-label={translate('{name} の通知', { name: bot.name })}
            />
          </SettingsRow>
        ))}
        {props.bots.length === 0 && (
          <SettingsRow label="Bot" description={translate('まだありません')}>
            <span />
          </SettingsRow>
        )}
      </SettingsGroup>
    </SettingsSection>
  )
}

/**
 * The chat behaviour pane (batch R; Orca's Settings > Chat): the
 * composer and transcript toggles, the shell-environment rows the
 * session launches read, the Claude prompt-cache timer, and the
 * confirmation toggles.
 */
export function ChatBehaviorPage(props: {
  behavior: ChatBehaviorSettings
  onChange: (patch: Partial<ChatBehaviorSettings>) => void
  promptCache: PromptCacheSettings | null
  onPromptCacheChange: (patch: Partial<PromptCacheSettings>) => void
}): React.JSX.Element {
  const { behavior } = props
  // Batch BN-1: the allowlist commits through the debounced settings
  // draft grammar (700ms / blur), parsed exactly as the Save button
  // parsed it; the button is gone (Orca has none for text fields).
  const allowlistDraft = useDebouncedSettingsTextDraft({
    value: behavior.shellEnvAllowlist.join('\n'),
    commit: (next) => {
      props.onChange({
        shellEnvAllowlist: next
          .split('\n')
          .map((name) => name.trim())
          .filter(Boolean)
      })
    }
  })
  return (
    <SettingsSection
      title={translate('チャット')}
      description={translate('入力欄と会話の表示、セッションの環境、確認ダイアログの振る舞いです。すべての Bot の会話に適用されます。')}
    >
      <SettingsGroup title={translate('入力')} description={translate('メッセージ入力欄の補助と、サイド会話の名前の付け方です。')}>
        <SettingsRow label={translate('スペルチェック')} description={translate('入力欄でスペルチェックを有効にします')}>
          <Switch
            checked={behavior.composerSpellcheck}
            onCheckedChange={(checked) => props.onChange({ composerSpellcheck: checked })}
            aria-label={translate('スペルチェック')}
          />
        </SettingsRow>
        <SettingsRow
          label={translate('Markdown 入力ルール')}
          description={translate('Cmd+B / Cmd+I で太字・斜体、リストの行で Enter を押すと次の項目が続きます')}
        >
          <Switch
            checked={behavior.composerMarkdown}
            onCheckedChange={(checked) => props.onChange({ composerMarkdown: checked })}
            aria-label={translate('Markdown 入力ルール')}
          />
        </SettingsRow>
        <SettingsRow
          label={translate('会話の自動命名')}
          description={translate('サイド会話の最初のメッセージから、タイトルを自動で付けます（既定のタイトルのままのときだけ）')}
        >
          <Switch
            checked={behavior.autoNameChats}
            onCheckedChange={(checked) => props.onChange({ autoNameChats: checked })}
            aria-label={translate('会話の自動命名')}
          />
        </SettingsRow>
        <SettingsRow
          label={translate('プロンプトの提案')}
          description={translate('Claude または Codex が返信すると、次のメッセージの候補が空のメッセージ欄に表示されます。Tab キーで入力できます。候補ごとに追加のリクエストが発生し、その Agent の使用量に含まれます。')}
        >
          <Switch
            checked={behavior.promptSuggestions}
            onCheckedChange={(checked) => props.onChange({ promptSuggestions: checked })}
            aria-label={translate('プロンプトの提案')}
          />
        </SettingsRow>
      </SettingsGroup>
      <SettingsGroup title={translate('表示')} description={translate('会話の読み方に関わる表示の切り替えです。')}>
        <SettingsRow label={translate('画像をインライン表示')} description={translate('オフにすると、メッセージ内の画像はリンクとして表示されます')}>
          <Switch
            checked={behavior.inlineVisuals}
            onCheckedChange={(checked) => props.onChange({ inlineVisuals: checked })}
            aria-label={translate('画像をインライン表示')}
          />
        </SettingsRow>
        <SettingsRow
          label={translate('リンクプレビュー')}
          description={translate('Web リンクにホバーするとプレビューカードが表示されます。カードを作るために Manta がページを取得するので、サイト側からそのリクエストが見えます。')}
        >
          <Switch
            checked={behavior.linkPreviews}
            onCheckedChange={(checked) => props.onChange({ linkPreviews: checked })}
            aria-label={translate('リンクプレビュー')}
          />
        </SettingsRow>
        <SettingsRow label={translate('新着マーカー')} description={translate('Bot を離れている間に届いたメッセージの先頭に区切りを表示します')}>
          <Switch
            checked={behavior.markNewMessages}
            onCheckedChange={(checked) => props.onChange({ markNewMessages: checked })}
            aria-label={translate('新着マーカー')}
          />
        </SettingsRow>
        <SettingsRow label={translate('送信時に最新へスクロール')} description={translate('自分のメッセージを送ったら、会話の末尾へスクロールします')}>
          <Switch
            checked={behavior.scrollToLatestOnSend}
            onCheckedChange={(checked) => props.onChange({ scrollToLatestOnSend: checked })}
            aria-label={translate('送信時に最新へスクロール')}
          />
        </SettingsRow>
        <SettingsRow label={translate('ターンの活動表示')} description={translate('ツール実行の行をどれだけ見せるかです')}>
          <FormSelect
            className="w-44"
            value={behavior.turnActivityDisplay}
            onValueChange={(value) =>
              props.onChange({
                turnActivityDisplay: value as ChatBehaviorSettings['turnActivityDisplay']
              })
            }
            options={[
              { value: 'full', label: translate('すべて') },
              { value: 'compact', label: translate('簡易（1行にまとめる）') },
              { value: 'hidden', label: translate('隠す') }
            ]}
          />
        </SettingsRow>
      </SettingsGroup>
      <SettingsGroup
        title={translate('セッションの環境')}
        description={translate('エージェントのプロセスが受け取る環境変数です。プロジェクトの環境変数とアカウントの固定値は、ここより優先されます。')}
      >
        <SettingsRow
          label={translate('シェル環境を引き継ぐ')}
          description={translate('オフにすると、最小限の変数と下の許可リストだけで起動します')}
        >
          <Switch
            checked={behavior.inheritShellEnvironment}
            onCheckedChange={(checked) =>
              props.onChange({ inheritShellEnvironment: checked })
            }
            aria-label={translate('シェル環境を引き継ぐ')}
          />
        </SettingsRow>
        <div className="flex flex-col gap-1.5 px-3 py-1">
          <Textarea
            value={allowlistDraft.value}
            onChange={(e) => allowlistDraft.onChange(e.target.value)}
            onBlur={allowlistDraft.onBlur}
            placeholder={translate('引き継がない場合に通す変数名（1行に1つ）')}
            aria-label={translate('環境変数の許可リスト')}
            className="min-h-14 text-[13px]"
          />
        </div>
      </SettingsGroup>
      <SettingsGroup
        title={translate('プロンプトキャッシュ')}
        description={translate('Claude の会話で、前のターンのプロンプトキャッシュが切れるまでの目安をヘッダーに出します。アイドル時のコンパクトも、この期限を目安に判断します。')}
      >
        <SettingsRow label={translate('残り時間を表示')} description={translate('Claude Bot のヘッダーにカウントダウンを出します')}>
          <Switch
            checked={props.promptCache?.timerEnabled ?? false}
            onCheckedChange={(checked) => props.onPromptCacheChange({ timerEnabled: checked })}
            aria-label={translate('プロンプトキャッシュの残り時間を表示')}
          />
        </SettingsRow>
        <SettingsRow label={translate('キャッシュの期限')} description={translate('プロバイダのプランに合わせます')}>
          <FormSelect
            className="w-44"
            value={String(props.promptCache?.ttlMs ?? 300000)}
            onValueChange={(value) =>
              props.onPromptCacheChange({ ttlMs: Number(value) as 300000 | 3600000 })
            }
            options={[
              { value: '300000', label: translate('5分') },
              { value: '3600000', label: translate('1時間') }
            ]}
          />
        </SettingsRow>
      </SettingsGroup>
      <SettingsGroup title={translate('確認')} description={translate('取り返しのつかない操作の前に確認します。')}>
        <SettingsRow label={translate('実行中の会話があるとき、終了前に確認')} description={translate('ウィンドウを閉じようとしたとき、実行中のターンがあれば確認します')}>
          <Switch
            checked={behavior.confirmCloseRunningConversation}
            onCheckedChange={(checked) =>
              props.onChange({ confirmCloseRunningConversation: checked })
            }
            aria-label={translate('実行中の会話があるとき、終了前に確認')}
          />
        </SettingsRow>
        <SettingsRow label={translate('自動化の削除前に確認')}>
          <Switch
            checked={behavior.confirmDeleteAutomation}
            onCheckedChange={(checked) =>
              props.onChange({ confirmDeleteAutomation: checked })
            }
            aria-label={translate('自動化の削除前に確認')}
          />
        </SettingsRow>
        <SettingsRow label={translate('会話の削除前に確認')} description={translate('サイド会話の削除で確認します')}>
          <Switch
            checked={behavior.confirmDeleteChat}
            onCheckedChange={(checked) => props.onChange({ confirmDeleteChat: checked })}
            aria-label={translate('会話の削除前に確認')}
          />
        </SettingsRow>
      </SettingsGroup>
    </SettingsSection>
  )
}
