/**
 * Bot proposals (batch I, F10): a bot can propose another bot, but
 * nothing is created until the owner presses Create — Orca's rule,
 * stated in its security doc ("New bots need you. A bot can propose
 * another bot, but nothing is created until you press Create bot.").
 *
 * A proposal is a small durable record in MANTA_HOME
 * (bot-proposals.json, written atomically like the other stores):
 * who proposed it, the suggested name / purpose / agent / account /
 * permission, and its state — pending, created (with the bot it
 * became), or dismissed. The proposal itself never creates anything;
 * the owner's Create press runs the ordinary creation path
 * (bots.ts createBot, the streamlined login flow included) and only
 * then is the proposal marked created. Dismissal creates nothing.
 *
 * The manager is deliberately thin: storage + validation + the two
 * owner decisions. Wakes and badges are the host's wiring (index.ts),
 * through the same deps shape ItemManager uses.
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { writeJsonFileAtomic } from './accounts'
import { accountExists } from './accounts'
import { GO_CREATE } from '../shared/opencode-account'
import {
  createBot,
  getBot,
  invalidBotNameError,
  isValidBotName,
  mantaHome,
  type AgentKind,
  type BotDefinition
} from './bots'
import { isPermissionChoice, type PermissionChoice } from './permission-modes'
import { PURPOSE_MAX_LENGTH } from './bots'

export type BotProposalStatus = 'pending' | 'created' | 'dismissed'

export interface BotProposal {
  id: string
  /** The proposing bot (id + name at proposal time). */
  fromBotId: string
  fromBotName: string
  /** The suggested bot name (a valid Manta bot name, not yet taken). */
  name: string
  purpose: string | null
  agent: AgentKind
  /**
   * The suggested account: an existing account name under the
   * agent's provider, or null for the creation flow's new-login
   * choice (the app allocates a fresh account at creation).
   */
  account: string | null
  permissionMode: PermissionChoice
  createdAt: string
  status: BotProposalStatus
  /** When the owner decided (create or dismiss), ISO; absent while pending. */
  resolvedAt?: string
  /** The bot the proposal became, when created. */
  createdBotName?: string
}

export interface BotProposalInput {
  name: string
  purpose?: string | null
  agent: AgentKind
  account?: string | null
  permissionMode?: PermissionChoice
}

export interface ProposalManagerDeps {
  /** Called after any proposal change (the host broadcasts it). */
  onChange?: () => void
  /**
   * The pending-proposal count per proposing bot changed (the
   * notification service's badge sync, items' onAttention shape).
   */
  onAttention?: (botName: string, count: number) => void
}

export function botProposalsPath(): string {
  return join(mantaHome(), 'bot-proposals.json')
}

const AGENTS: readonly string[] = ['claude-code', 'codex', 'antigravity', 'opencode-go']

function normalizeProposal(raw: unknown): BotProposal | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null
  const p = raw as Record<string, unknown>
  if (typeof p['id'] !== 'string' || !p['id']) return null
  if (typeof p['fromBotId'] !== 'string' || typeof p['fromBotName'] !== 'string') return null
  if (typeof p['name'] !== 'string' || !isValidBotName(p['name'])) return null
  if (typeof p['agent'] !== 'string' || !AGENTS.includes(p['agent'])) return null
  if (!isPermissionChoice(p['permissionMode'])) return null
  if (
    p['status'] !== 'pending' &&
    p['status'] !== 'created' &&
    p['status'] !== 'dismissed'
  ) {
    return null
  }
  return {
    id: p['id'],
    fromBotId: p['fromBotId'],
    fromBotName: p['fromBotName'],
    name: p['name'],
    purpose: typeof p['purpose'] === 'string' && p['purpose'] ? p['purpose'] : null,
    agent: p['agent'] as AgentKind,
    account: typeof p['account'] === 'string' && p['account'] ? p['account'] : null,
    permissionMode: p['permissionMode'],
    createdAt: typeof p['createdAt'] === 'string' ? p['createdAt'] : '',
    status: p['status'],
    ...(typeof p['resolvedAt'] === 'string' ? { resolvedAt: p['resolvedAt'] } : {}),
    ...(typeof p['createdBotName'] === 'string'
      ? { createdBotName: p['createdBotName'] }
      : {})
  }
}

/** All recorded proposals, newest first; a missing file reads as none. */
export function listProposals(): BotProposal[] {
  const path = botProposalsPath()
  if (!existsSync(path)) return []
  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    throw new Error(`Bot proposals are unreadable: ${path}`)
  }
  const rows = Array.isArray(parsed)
    ? parsed
    : ((parsed as { proposals?: unknown })?.proposals ?? [])
  if (!Array.isArray(rows)) throw new Error(`Bot proposals are unreadable: ${path}`)
  return rows
    .map(normalizeProposal)
    .filter((p): p is BotProposal => p !== null)
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
}

function writeProposals(proposals: BotProposal[]): void {
  writeJsonFileAtomic(botProposalsPath(), proposals)
}

export class ProposalManager {
  constructor(private deps: ProposalManagerDeps = {}) {}

  /** Pending proposals for one proposing bot (the badge count). */
  pendingCountFor(botName: string): number {
    return listProposals().filter(
      (p) => p.status === 'pending' && p.fromBotName === botName
    ).length
  }

  /** All bots with pending proposals and their counts (the startup seed). */
  pendingCounts(): Map<string, number> {
    const counts = new Map<string, number>()
    for (const proposal of listProposals()) {
      if (proposal.status !== 'pending') continue
      counts.set(proposal.fromBotName, (counts.get(proposal.fromBotName) ?? 0) + 1)
    }
    return counts
  }

  /**
   * Record a bot's proposal. Validation is the creation path's own:
   * the name must be a valid bot name that no existing bot and no
   * other pending proposal already claims (two pending proposals for
   * one name would race the owner's Create presses), the agent must
   * be a real kind, and a named account must exist under that agent
   * (a proposal suggests; it cannot invent accounts — the new-login
   * choice is the null account).
   */
  propose(fromBot: BotDefinition, input: BotProposalInput): BotProposal {
    const name = typeof input.name === 'string' ? input.name.trim() : ''
    if (!isValidBotName(name)) {
      throw invalidBotNameError(name)
    }
    if (getBot(name)) throw new Error(`A bot named "${name}" already exists`)
    if (!AGENTS.includes(input.agent)) {
      throw new Error(`Unknown agent: ${String(input.agent)}`)
    }
    const purpose =
      typeof input.purpose === 'string' && input.purpose.trim()
        ? input.purpose.trim()
        : null
    if (purpose && purpose.length > PURPOSE_MAX_LENGTH) {
      throw new Error(`Purpose is too long: up to ${PURPOSE_MAX_LENGTH} characters`)
    }
    const account = input.account ?? null
    if (account !== null && !accountExists(input.agent, account)) {
      throw new Error(
        `No ${input.agent} account named "${account}" — omit --account for a fresh login`
      )
    }
    const permissionMode = input.permissionMode ?? 'own'
    if (!isPermissionChoice(permissionMode)) {
      throw new Error(`Unknown permission mode: ${String(input.permissionMode)}`)
    }
    const proposals = listProposals()
    if (proposals.some((p) => p.status === 'pending' && p.name === name)) {
      throw new Error(`A pending proposal already suggests the name "${name}"`)
    }
    const proposal: BotProposal = {
      id: randomUUID(),
      fromBotId: fromBot.id,
      fromBotName: fromBot.name,
      name,
      purpose,
      agent: input.agent,
      account,
      permissionMode,
      createdAt: new Date().toISOString(),
      status: 'pending'
    }
    writeProposals([proposal, ...proposals])
    this.changed(fromBot.name)
    return proposal
  }

  /**
   * The owner's Create press: run the ordinary creation path with
   * the proposal's fields and mark the proposal created. When
   * creation refuses (the name was taken in the meantime, an account
   * vanished), the error propagates and the proposal stays pending —
   * the owner can still dismiss it or fix and press again.
   */
  createFromProposal(proposalId: string): { proposal: BotProposal; bot: BotDefinition } {
    const proposals = listProposals()
    const proposal = proposals.find((p) => p.id === proposalId)
    if (!proposal) throw new Error(`Unknown proposal: ${proposalId}`)
    if (proposal.status !== 'pending') {
      throw new Error(`Proposal for "${proposal.name}" is already ${proposal.status}`)
    }
    const bot = createBot({
      name: proposal.name,
      agent: proposal.agent,
      permissionMode: proposal.permissionMode,
      // The approval card explicitly promises a new login when omitted.
      ...(proposal.account ? { account: proposal.account }
        : proposal.agent === 'opencode-go' ? { account: GO_CREATE } : {}),
      ...(proposal.purpose ? { purpose: proposal.purpose } : {})
    })
    proposal.status = 'created'
    proposal.resolvedAt = new Date().toISOString()
    proposal.createdBotName = bot.name
    writeProposals(proposals)
    this.changed(proposal.fromBotName)
    return { proposal, bot }
  }

  /** The owner's dismiss: record it; nothing is created. */
  dismissProposal(proposalId: string): BotProposal {
    const proposals = listProposals()
    const proposal = proposals.find((p) => p.id === proposalId)
    if (!proposal) throw new Error(`Unknown proposal: ${proposalId}`)
    if (proposal.status !== 'pending') {
      throw new Error(`Proposal for "${proposal.name}" is already ${proposal.status}`)
    }
    proposal.status = 'dismissed'
    proposal.resolvedAt = new Date().toISOString()
    writeProposals(proposals)
    this.changed(proposal.fromBotName)
    return proposal
  }

  private changed(botName: string): void {
    try {
      this.deps.onAttention?.(botName, this.pendingCountFor(botName))
    } catch {
      // Attention sync must never fail the decision it follows.
    }
    this.deps.onChange?.()
  }
}
