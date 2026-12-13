import { useEffect, useState } from 'react'
import { Check, ChevronDown, Search, Zap } from 'lucide-react'
import { modelSearchMatcher, modelSearchText } from '@shared/composer-autocomplete'
import { modelPickerSections } from '@shared/model-picker-sections'
import {
  contextUsageRingReadout,
  formatContextTokenCount,
  keyContextUsageRows,
  type ContextUsageSummary
} from '@shared/context-usage'
import { resolveBotDefaultPermission } from '@shared/bot-permission-default'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@renderer/components/ui/dropdown-menu'
import { Switch } from '@renderer/components/ui/switch'
import { Popover, PopoverContent, PopoverTrigger } from '@renderer/components/ui/popover'
import { cn } from '@renderer/lib/class-names'
import { t as translate } from '@renderer/lib/i18n'
import type {
  AgentKind,
  ComposerCatalog,
  EffortOption,
  ModelOption,
  PermissionChoice,
  PermissionMode
} from '@renderer/types'
import {
  agentLabel,
  supportedPermissionModes,
  PERMISSION_MODE_LABELS,
  goFullWarning,
  permissionModeDescriptions,
  PERMISSION_MODE_ICONS
} from '@renderer/lib/agent-permissions'
import { ProviderIcon } from '@renderer/components/usage/UsageStrip'

/**
 * The model + effort picker chips (batch F/M for the main composer;
 * shared since batch N). One component, three composers: the main
 * conversation, a side chat, and — for the single bot that would
 * answer — a group room. Every surface feeds it that conversation's
 * own catalog and writes back through that conversation's own
 * setters, so a chip never displays one conversation's choice while
 * steering another's session. `subject` names whose choices these
 * are in the labels (この会話 / the member bot's name in a group),
 * so a group chip never reads as a room-wide setting.
 */
/**
 * The creation dialog's agent field (batch BO; Orca's
 * BotAgentLaunchPicker over AgentLaunchPickerDropdown): one field
 * whose popover carries the whole launch setup — the leading
 * チャット既定 choice, a search across agents & models, the provider
 * icon rail, the pane agent's model list, the 推論レベル column
 * (radio stops + the Ultracode toggle), and the 権限 footer. Picks
 * commit to the form at once, as Orca's do: a model pick closes the
 * popover, effort/permission edits apply live and keep it open.
 *
 * Manta's differences from Orca's surface, all recorded in
 * BENCHMARK §72: the pane follows the form's agent (a rail click is
 * the agent switch — Orca keeps a separate pane draft); the 高速
 * row is absent because a bot record stores no mode (mode is a
 * per-conversation choice since BN-6); other agents' panes read the
 * static catalog (the account field below has not picked an account
 * for them yet — the current agent's pane is the dialog's
 * account-resolved list); the permission footer expands inline
 * instead of opening a nested menu.
 */
export function CreateAgentLaunchPicker(props: {
  agents: AgentKind[]
  agent: AgentKind
  defaultAgent: AgentKind
  model: string
  effort: string
  models: ModelOption[]
  effortOptions: EffortOption[]
  permissionMode: PermissionChoice
  chatPermission: PermissionChoice
  chatPermissionLoaded: boolean
  onAgent: (kind: AgentKind) => void
  onModel: (model: string) => void
  onEffort: (effort: string) => void
  onPermission: (choice: PermissionChoice) => void
  onChatDefault: () => void
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [legacyExpanded, setLegacyExpanded] = useState(false)
  const [permOpen, setPermOpen] = useState(false)
  const [otherCatalogs, setOtherCatalogs] = useState<
    Partial<Record<AgentKind, ModelOption[]>>
  >({})
  const searching = query.trim().length > 0
  const chatDefaultChosen =
    props.agent === props.defaultAgent &&
    props.model === '' &&
    props.effort === '' &&
    props.permissionMode === 'own'
  const ultracodeOption = props.effortOptions.find(
    (option) => option.value === 'ultracode'
  )
  const effortStops = props.effortOptions.filter(
    (option) => option.value !== 'ultracode'
  )
  const ultracodeOn = props.effort === 'ultracode'
  const sections = modelPickerSections({
    agent: props.agent,
    models: props.models,
    current: props.model,
    query: '',
    expanded: legacyExpanded
  })
  const matcher = modelSearchMatcher(query)
  const matchesModel = (model: ModelOption): boolean =>
    !matcher ||
    matcher(modelSearchText([model.id, model.label, model.description ?? '']))
  const catalogFor = (kind: AgentKind): ModelOption[] =>
    kind === props.agent ? props.models : (otherCatalogs[kind] ?? [])

  // Other agents' model lists come from the static catalog (no
  // account picked for them in this form yet); fetched once per open.
  useEffect(() => {
    if (!open) return
    let live = true
    for (const kind of props.agents) {
      if (kind === props.agent || otherCatalogs[kind]) continue
      window.manta
        .getModelCatalog(kind, null)
        .then(({ models }) => {
          if (live) {
            setOtherCatalogs((prev) => ({ ...prev, [kind]: models }))
          }
        })
        .catch(() => undefined)
    }
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open ])

  const resolvedPermission = resolveBotDefaultPermission(
    supportedPermissionModes(props.agent),
    'own',
    props.chatPermission
  )
  const resolvedPermissionLabel =
    resolvedPermission.choice === 'own'
      ? translate('エージェント自身の設定')
      : PERMISSION_MODE_LABELS[resolvedPermission.choice]
  const PermissionIcon =
    props.permissionMode === 'own'
      ? resolvedPermission.choice === 'own'
        ? null
        : PERMISSION_MODE_ICONS[resolvedPermission.choice as PermissionMode]
      : PERMISSION_MODE_ICONS[props.permissionMode as PermissionMode]
  const modelLabel =
    props.models.find((model) => model.id === props.model)?.label ??
    (props.model || translate('既定のモデル'))

  const modelRow = (
    kind: AgentKind,
    model: ModelOption
  ): React.JSX.Element => {
    const checked = kind === props.agent && props.model === model.id
    return (
      <button
        key={`${kind}:${model.id}`}
        type="button"
        data-create-model-row={model.id}
        className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent"
        onClick={() => {
          if (kind !== props.agent) props.onAgent(kind)
          props.onModel(model.id)
          setOpen(false)
        }}
      >
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate">{model.label}</span>
          {model.description && (
            <span className="truncate text-xs text-muted-foreground">
              {model.description}
            </span>
          )}
        </span>
        {checked && <Check className="size-4 shrink-0" />}
      </button>
    )
  }
  const effortRow = (value: string, label: string): React.JSX.Element => {
    const checked = !ultracodeOn && props.effort === value
    return (
      <button
        key={value || 'default'}
        type="button"
        role="radio"
        aria-checked={checked}
        data-create-effort-row={value}
        className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent"
        onClick={() => props.onEffort(value)}
      >
        <span
          className={cn(
            'flex size-3.5 shrink-0 items-center justify-center rounded-full border',
            checked ? 'border-primary' : 'border-input'
          )}
        >
          {checked && <span className="size-1.5 rounded-full bg-primary" />}
        </span>
        <span className="min-w-0 flex-1 truncate">{label}</span>
      </button>
    )
  }

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) {
          setQuery('')
          setLegacyExpanded(false)
          setPermOpen(false)
        }
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          className="create-agent-picker-trigger flex h-9 w-full items-center gap-2 rounded-md border border-input bg-transparent px-3 text-sm shadow-xs hover:bg-accent/50 focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
          aria-label={translate('エージェント')}
        >
          {chatDefaultChosen ? (
            <>
              <span className="size-2.5 shrink-0 rounded-full bg-muted-foreground/60" />
              <span className="min-w-0 flex-1 truncate text-left">
                {translate('チャット既定')}
              </span>
            </>
          ) : (
            <>
              <ProviderIcon provider={props.agent} size={14} />
              <span className="shrink-0">{agentLabel(props.agent)}</span>
              <span className="min-w-0 flex-1 truncate text-left text-muted-foreground">
                {modelLabel}
              </span>
            </>
          )}
          <ChevronDown className="size-4 shrink-0 opacity-50" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="create-agent-picker w-[36rem] max-w-[90vw] p-0"
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          const input = document.querySelector<HTMLInputElement>(
            '.create-agent-picker input'
          )
          input?.focus()
        }}
      >
        <button
          type="button"
          data-create-chat-default=""
          className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-accent"
          onClick={() => {
            props.onChatDefault()
            setOpen(false)
          }}
        >
          <span className="size-2.5 shrink-0 rounded-full bg-muted-foreground/60" />
          <span className="min-w-0 flex-1 truncate">{translate('チャット既定')}</span>
          {chatDefaultChosen && <Check className="size-4 shrink-0" />}
        </button>
        <div className="flex items-center gap-2 border-y border-border px-3">
          <Search className="size-4 shrink-0 text-muted-foreground" />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={translate('すべてのエージェントとモデルを検索…')}
            aria-label={translate('すべてのエージェントとモデルを検索…')}
            className="flex h-9 w-full bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          />
        </div>
        {searching ? (
          <div className="max-h-80 overflow-y-auto p-1">
            {props.agents.map((kind) => {
              const matches = catalogFor(kind).filter(matchesModel)
              if (matches.length === 0) return null
              return (
                <div key={kind}>
                  <div className="flex items-center gap-2 px-2 py-1.5 text-xs font-medium text-muted-foreground">
                    <ProviderIcon provider={kind} size={12} />
                    {agentLabel(kind)}
                  </div>
                  {matches.map((model) => modelRow(kind, model))}
                </div>
              )
            })}
            {props.agents.every(
              (kind) => catalogFor(kind).filter(matchesModel).length === 0
            ) && (
              <div className="py-6 text-center text-sm text-muted-foreground">
                {translate('一致するものがありません')}
              </div>
            )}
          </div>
        ) : (
          <div className="flex min-h-0">
            <div className="flex flex-col gap-1 border-r border-border p-1.5">
              {props.agents.map((kind) => (
                <button
                  key={kind}
                  type="button"
                  title={agentLabel(kind)}
                  aria-label={agentLabel(kind)}
                  data-create-agent-tab={kind}
                  className={cn(
                    'flex size-8 items-center justify-center rounded-md hover:bg-accent',
                    kind === props.agent && 'bg-accent'
                  )}
                  onClick={() => props.onAgent(kind)}
                >
                  <ProviderIcon provider={kind} size={16} />
                </button>
              ))}
            </div>
            <div className="max-h-80 min-w-0 flex-1 overflow-y-auto p-1">
              <button
                type="button"
                data-create-model-row=""
                className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent"
                onClick={() => {
                  props.onModel('')
                  setOpen(false)
                }}
              >
                <span className="min-w-0 flex-1 truncate">
                  {translate('既定のモデル')}
                </span>
                {props.model === '' && <Check className="size-4 shrink-0" />}
              </button>
              {sections.rows.map((model) => modelRow(props.agent, model))}
              {sections.legacy && !legacyExpanded && (
                <button
                  type="button"
                  className="w-full rounded-md px-2 py-1.5 text-left text-sm text-muted-foreground hover:bg-accent"
                  onClick={() => setLegacyExpanded(true)}
                >
                  {translate('その他のモデル')} ({sections.legacy.count})
                </button>
              )}
              {sections.legacy &&
                legacyExpanded &&
                sections.legacy.rows.map((model) =>
                  modelRow(props.agent, model)
                )}
            </div>
            <div className="w-44 shrink-0 border-l border-border p-1.5">
              <div className="px-2 py-1 text-xs font-medium text-muted-foreground">
                {translate('推論レベル')}
              </div>
              <div role="radiogroup" aria-label={translate('推論レベル')}>
                {effortRow('', translate('既定'))}
                {effortStops.map((option) =>
                  effortRow(option.value, option.label)
                )}
              </div>
              {ultracodeOption && (
                <div className="mt-1 flex items-center gap-2 border-t border-border px-2 pt-2">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm">
                      {ultracodeOption.label}
                    </span>
                    {ultracodeOption.description && (
                      <span className="block truncate text-xs text-muted-foreground">
                        {ultracodeOption.description}
                      </span>
                    )}
                  </span>
                  <Switch
                    checked={ultracodeOn}
                    onCheckedChange={(checked) =>
                      props.onEffort(checked ? 'ultracode' : '')
                    }
                    aria-label={ultracodeOption.label}
                  />
                </div>
              )}
            </div>
          </div>
        )}
        {permOpen && (
          <div className="border-t border-border p-1">
            {props.agent !== 'opencode-go' && <button
              type="button"
              data-create-permission-row="own"
              className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent"
              onClick={() => props.onPermission('own')}
            >
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate">{translate('チャットの既定と同じ')}</span>
                <span className="truncate text-xs text-muted-foreground">
                  {props.chatPermissionLoaded
                    ? resolvedPermissionLabel
                    : translate('チャットの既定')}
                </span>
              </span>
              {props.permissionMode === 'own' && (
                <Check className="size-4 shrink-0" />
              )}
            </button>}
            {supportedPermissionModes(props.agent).map((mode) => (
              <button
                key={mode}
                type="button"
                data-create-permission-row={mode}
                className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent"
                onClick={() => props.onPermission(mode)}
              >
                <span className="min-w-0 flex-1 truncate">
                  {PERMISSION_MODE_LABELS[mode]}
                </span>
                {props.permissionMode === mode && (
                  <Check className="size-4 shrink-0" />
                )}
              </button>
            ))}
            {props.agent === 'opencode-go' && <p className="p-2 text-xs text-destructive">Workspace access · {permissionModeDescriptions().workspace}<br />Full access · {goFullWarning()}</p>}
          </div>
        )}
        <button
          type="button"
          className="flex w-full items-center gap-2 border-t border-border px-3 py-2 text-left text-sm hover:bg-accent"
          aria-expanded={permOpen}
          onClick={() => setPermOpen((value) => !value)}
        >
          <span className="text-muted-foreground">{translate('権限')}</span>
          <span className="flex min-w-0 flex-1 items-center gap-1.5 truncate">
            {PermissionIcon && <PermissionIcon className="size-3.5 shrink-0" />}
            {props.permissionMode === 'own'
              ? props.chatPermissionLoaded
                ? `${translate('チャットと同じ')} · ${resolvedPermissionLabel}`
                : translate('チャットの既定と同じ')
              : PERMISSION_MODE_LABELS[props.permissionMode]}
          </span>
          <ChevronDown
            className={cn('size-4 shrink-0 opacity-50', permOpen && 'rotate-180')}
          />
        </button>
      </PopoverContent>
    </Popover>
  )
}

/**
 * The composer's launch pill (batch BO; Orca's
 * NativeChatSessionOptionPickers): ONE resting pill — provider
 * icon + model label + the option values (effort, then the mode
 * value) joined with " · " — opening one menu that stacks the
 * model list, the effort stops with the Ultracode toggle, and the
 * mode rows. Batches M/N/BN-6 built this surface as separate
 * model/effort/mode chips; the resting form was never classified
 * against Orca's pill until the owner's side-by-side (BO addendum
 * 1), and §70's fixes were per-descriptor, so the chips stayed.
 * The permission chip and the plan chip are separate controls in
 * Orca too and keep their own forms (§38/§70 records stand).
 *
 * Menu behavior keeps the house grammar: a model pick applies and
 * closes; effort/ultracode/mode edits apply and keep the menu open.
 * The default service tier adds nothing to the pill (Orca's
 * isDefaultServiceTier rule); fast mode appears only while on.
 */
export function ModelEffortChips(props: {
  catalog: ComposerCatalog | null
  botModel: string | null
  botEffort: string | null
  subject: string
  agent?: string
  onModel: (model: string) => void
  onEffort: (effort: string) => void
  onMode?: (choice: string | null) => void
}): React.JSX.Element {
  const catalog = props.catalog
  // The model menu's search + legacy fold (batch BN-6): the search
  // matches on Orca's separator-normalised multi-term rule over
  // id+label+description, and superseded models fold behind one
  // expander until the owner opens it or a search reaches them.
  const [modelQuery, setModelQuery] = useState('')
  const [legacyExpanded, setLegacyExpanded] = useState(false)
  const matcher = modelSearchMatcher(modelQuery)
  const sections = catalog
    ? modelPickerSections({
        agent: props.agent,
        models: catalog.models,
        current: catalog.modelChoice,
        query: modelQuery,
        expanded: legacyExpanded
      })
    : null
  const matchesModel = (model: ComposerCatalog['models'][number]): boolean =>
    !matcher ||
    matcher(modelSearchText([model.id, model.label, model.description ?? '']))
  const visibleRows = (sections?.rows ?? []).filter(matchesModel)
  const visibleLegacy = (sections?.legacy?.rows ?? []).filter(matchesModel)
  const searching = modelQuery.trim().length > 0
  const ultracodeOn = catalog?.effortChoice === 'ultracode'
  const mode = catalog?.mode ?? null
  const modelRow = (model: ComposerCatalog['models'][number]): React.JSX.Element => (
    <DropdownMenuRadioItem key={model.id} value={model.id}>
      <span className="flex flex-col">
        <span>{model.label}</span>
        {model.description && (
          <span className="text-xs text-muted-foreground">{model.description}</span>
        )}
      </span>
    </DropdownMenuRadioItem>
  )
  // The pill's resting label: the model, then the option values in
  // Orca's order (effort first, then speed). At the inherit choice
  // the effort segment names what will actually run — the bot's
  // pinned effort, else the effective model's own default — rather
  // than a bare "default".
  const effectiveModelRow = catalog
    ? (catalog.models.find((model) => model.id === catalog.modelChoice) ??
      catalog.models.find((model) => model.isDefault) ??
      catalog.models[0])
    : undefined
  const effortLabelOf = (value: string): string =>
    catalog?.efforts.find((entry) => entry.value === value)?.label ?? value
  const modelLabel = catalog?.modelFallback
    ? (catalog.modelFallback.using ?? translate('既定のモデル'))
    : catalog?.modelChoice
      ? (catalog.models.find((model) => model.id === catalog.modelChoice)
          ?.label ?? translate('既定のモデル'))
      : translate('既定のモデル')
  const effortLabel = !catalog?.effortAvailable
    ? null
    : ultracodeOn && catalog.ultracode
      ? catalog.ultracode.label
      : catalog.effortChoice
        ? effortLabelOf(catalog.effortChoice)
        : props.botEffort
          ? effortLabelOf(props.botEffort)
          : effectiveModelRow?.defaultEffort
            ? effortLabelOf(effectiveModelRow.defaultEffort)
            : translate('エフォート既定')
  const modeLabel =
    mode?.kind === 'fast' && mode.on
      ? translate('高速モード')
      : mode?.kind === 'tier' && mode.choice
        ? (mode.tiers.find((tier) => tier.value === mode.choice)?.label ??
          null)
        : null
  const pillLabel = [modelLabel, effortLabel, modeLabel]
    .filter((part): part is string => Boolean(part))
    .join(' · ')
  const keepOpen = (event: Event): void => event.preventDefault()
  return (
    <DropdownMenu
      onOpenChange={(open) => {
        if (!open) {
          setModelQuery('')
          setLegacyExpanded(false)
        }
      }}
    >
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={translate('{subject}のモデル', { subject: props.subject })}
          title={translate('{subject}のモデル', { subject: props.subject })}
          className="model-chip flex h-7 max-w-64 min-w-0 items-center gap-1 rounded-full bg-foreground/5 px-2 text-2xs font-medium text-muted-foreground hover:bg-foreground/10 focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
        >
          {props.agent === 'claude-code' ||
          props.agent === 'codex' ||
          props.agent === 'antigravity' || props.agent === 'opencode-go' ? (
            <ProviderIcon provider={props.agent} size={14} />
          ) : null}
          <span className="min-w-0 flex-1 truncate text-left">{pillLabel}</span>
          <ChevronDown className="size-3.5 shrink-0" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-80">
        <DropdownMenuLabel>{props.subject}{translate('のモデル')}</DropdownMenuLabel>
        {(catalog?.models.length ?? 0) > 4 && (
          <div className="px-1 pb-1">
            <input
              value={modelQuery}
              onChange={(event) => {
                setModelQuery(event.target.value)
                setLegacyExpanded(false)
              }}
              onKeyDown={(event) => event.stopPropagation()}
              placeholder={translate('モデルを検索…')}
              aria-label={translate('モデルを検索…')}
              autoFocus
              className="w-full rounded-md bg-foreground/5 px-2 py-1.5 text-xs outline-none placeholder:text-muted-foreground"
            />
          </div>
        )}
        {catalog?.modelFallback && (
          <div className="mx-1 mb-1 rounded-md bg-destructive/10 px-2 py-1.5 text-xs leading-relaxed text-destructive">
            {translate('「')}{catalog.modelFallback.stored}
            {translate('」はこのアカウントでは使えないため、既定のモデル')}{catalog.modelFallback.using
              ? translate('（{using}）', { using: catalog.modelFallback.using })
              : ''}
            {translate('で実行します')}</div>
        )}
        <DropdownMenuRadioGroup
          value={catalog?.modelChoice ?? ''}
          onValueChange={(value) => props.onModel(value)}
        >
          <DropdownMenuRadioItem value="">
            <span className="flex flex-col">
              <span>{translate('既定のモデル')}</span>
              <span className="text-xs text-muted-foreground">
                {translate('ボットの設定')}{props.botModel ? translate('（{botModel}）', { botModel: props.botModel }) : translate('（エージェント標準）')}
                {translate('に従います')}</span>
            </span>
          </DropdownMenuRadioItem>
          {visibleRows.map(modelRow)}
          {(searching || legacyExpanded) && visibleLegacy.map(modelRow)}
          {catalog?.modelChoice &&
            !catalog.models.some((model) => model.id === catalog.modelChoice) && (
              <DropdownMenuRadioItem value={catalog.modelChoice}>
                {catalog.modelChoice}
              </DropdownMenuRadioItem>
            )}
        </DropdownMenuRadioGroup>
        {searching && visibleRows.length === 0 && visibleLegacy.length === 0 && (
          <div className="px-2 py-1.5 text-xs text-muted-foreground">
            {translate('一致するものがありません')}
          </div>
        )}
        {sections?.legacy && !legacyExpanded && !searching && (
          <DropdownMenuItem
            onSelect={(event) => {
              event.preventDefault()
              setLegacyExpanded(true)
            }}
          >
            <span className="text-muted-foreground">
              {translate('その他のモデル')} ({sections.legacy.count})
            </span>
          </DropdownMenuItem>
        )}
        {catalog?.effortAvailable && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel>{props.subject}{translate('のエフォート')}</DropdownMenuLabel>
            <DropdownMenuItem
              onSelect={(event) => {
                keepOpen(event)
                props.onEffort('')
              }}
            >
              <span className="flex w-full items-center gap-2">
                <span className="flex flex-1 flex-col">
                  <span>{translate('既定のエフォート')}</span>
                  <span className="text-xs text-muted-foreground">
                    {translate('ボットの設定')}{props.botEffort ? translate('（{botEffort}）', { botEffort: props.botEffort }) : translate('（モデルの標準）')}
                    {translate('に従います')}</span>
                </span>
                {!ultracodeOn && !catalog.effortChoice && (
                  <Check className="size-3.5 shrink-0" />
                )}
              </span>
            </DropdownMenuItem>
            {catalog.efforts.map((effort) => (
              <DropdownMenuItem
                key={effort.value}
                onSelect={(event) => {
                  keepOpen(event)
                  props.onEffort(effort.value)
                }}
              >
                <span className="flex w-full items-center gap-2">
                  <span className="flex flex-1 flex-col">
                    <span>{effort.label}</span>
                    {effort.description && (
                      <span className="text-xs text-muted-foreground">
                        {effort.description}
                      </span>
                    )}
                  </span>
                  {!ultracodeOn && catalog.effortChoice === effort.value && (
                    <Check className="size-3.5 shrink-0" />
                  )}
                </span>
              </DropdownMenuItem>
            ))}
            {catalog.ultracode && (
              <DropdownMenuItem
                onSelect={(event) => {
                  keepOpen(event)
                  props.onEffort(ultracodeOn ? '' : 'ultracode')
                }}
              >
                <span className="flex w-full items-center gap-2">
                  <span className="flex flex-1 flex-col">
                    <span>{catalog.ultracode.label}</span>
                    {catalog.ultracode.description && (
                      <span className="text-xs text-muted-foreground">
                        {catalog.ultracode.description}
                      </span>
                    )}
                  </span>
                  {ultracodeOn && <Check className="size-3.5 shrink-0" />}
                </span>
              </DropdownMenuItem>
            )}
          </>
        )}
        {mode?.kind === 'fast' && props.onMode && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onSelect={(event) => {
                keepOpen(event)
                props.onMode?.(mode.on ? null : 'fast')
              }}
            >
              <span className="flex w-full items-center gap-2">
                <Zap className="size-3.5 shrink-0" />
                <span className="flex-1">{translate('高速モード')}</span>
                {mode.on && <Check className="size-3.5 shrink-0" />}
              </span>
            </DropdownMenuItem>
          </>
        )}
        {mode?.kind === 'tier' && props.onMode && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel>{props.subject}{translate('の速度')}</DropdownMenuLabel>
            <DropdownMenuItem
              onSelect={(event) => {
                keepOpen(event)
                props.onMode?.(null)
              }}
            >
              <span className="flex w-full items-center gap-2">
                <span className="flex flex-1 flex-col">
                  <span>{translate('既定の速度')}</span>
                  <span className="text-xs text-muted-foreground">
                    {translate('モデルの標準の速度で実行します')}
                  </span>
                </span>
                {!mode.choice && <Check className="size-3.5 shrink-0" />}
              </span>
            </DropdownMenuItem>
            {mode.tiers.map((tier) => (
              <DropdownMenuItem
                key={tier.value}
                onSelect={(event) => {
                  keepOpen(event)
                  props.onMode?.(tier.value)
                }}
              >
                <span className="flex w-full items-center gap-2">
                  <span className="flex flex-1 flex-col">
                    <span>{tier.label}</span>
                    {tier.description && (
                      <span className="text-xs text-muted-foreground">
                        {tier.description}
                      </span>
                    )}
                  </span>
                  {mode.choice === tier.value && (
                    <Check className="size-3.5 shrink-0" />
                  )}
                </span>
              </DropdownMenuItem>
            ))}
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/**
 * The context-usage ring (batch BN-6; Orca's
 * NativeChatContextUsageRing at Manta's scale): a 16px ring at the
 * composer toolbar's right edge, drawn only while the conversation's
 * session reports usage — a provider that reports none hides it.
 * The hover card breaks the window down by category; deferred rows
 * sit outside the window and show tokens, not a percentage.
 */
export function ContextUsageRing(props: {
  usage: ContextUsageSummary
}): React.JSX.Element {
  const readout = contextUsageRingReadout(props.usage)
  const radius = 7
  const circumference = 2 * Math.PI * radius
  const rows = keyContextUsageRows(props.usage.rows)
  const counted = rows.filter(({ row }) => !row.deferred)
  const deferred = rows.filter(({ row }) => row.deferred)
  return (
    <div
      className="context-usage-ring group relative flex shrink-0 items-center"
      onMouseDown={(event) => event.preventDefault()}
    >
      <svg
        width="16"
        height="16"
        viewBox="0 0 16 16"
        role="img"
        aria-label={translate('コンテキスト使用率 {pct}%', {
          pct: String(Math.round(props.usage.percentage))
        })}
        className={readout.critical ? 'text-destructive' : 'text-muted-foreground'}
      >
        <circle
          cx="8"
          cy="8"
          r={radius}
          fill="none"
          strokeWidth="2"
          className="stroke-foreground/15"
        />
        <circle
          cx="8"
          cy="8"
          r={radius}
          fill="none"
          strokeWidth="2"
          stroke="currentColor"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - readout.filled / 100)}
          transform="rotate(-90 8 8)"
        />
      </svg>
      <div className="pointer-events-none absolute right-0 bottom-full z-40 mb-2 hidden w-64 rounded-lg border border-border bg-popover p-3 text-xs shadow-md group-hover:block">
        <div className="mb-1 flex items-baseline justify-between">
          <span className="font-medium text-foreground">{translate('コンテキスト')}</span>
          <span className="text-muted-foreground">
            {readout.tokens
              ? `${readout.tokens.used} / ${readout.tokens.window}`
              : `${Math.round(props.usage.percentage)}%`}
          </span>
        </div>
        {props.usage.estimated && (
          <div className="mb-1 text-muted-foreground">
            {translate('推定（直前の応答から）')}
          </div>
        )}
        {counted.map(({ key, row }) => (
          <div key={key} className="flex items-baseline justify-between gap-2 py-0.5">
            <span className="truncate text-muted-foreground">{row.name}</span>
            <span className="shrink-0 text-foreground">
              {formatContextTokenCount(row.tokens)}
              {row.percentage !== null ? ` (${Math.round(row.percentage)}%)` : ''}
            </span>
          </div>
        ))}
        {deferred.length > 0 && (
          <>
            <div className="mt-1.5 border-t border-border pt-1.5 text-muted-foreground">
              {translate('遅延読み込み（ウィンドウ外）')}
            </div>
            {deferred.map(({ key, row }) => (
              <div key={key} className="flex items-baseline justify-between gap-2 py-0.5">
                <span className="truncate text-muted-foreground">{row.name}</span>
                <span className="shrink-0 text-foreground">
                  {formatContextTokenCount(row.tokens)}
                </span>
              </div>
            ))}
          </>
        )}
      </div>
    </div>
  )
}
