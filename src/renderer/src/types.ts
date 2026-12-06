export type AgentKind = 'claude-code' | 'codex'
export type PermissionMode = 'ask' | 'full'

export interface LoginStatus {
  loggedIn: boolean
  expiresAt: string | null
  expired: boolean
}

export interface BotSummary {
  name: string
  agent: AgentKind
  permissionMode: PermissionMode
  projects: { path: string }[]
  defaultProject: string | null
  workers: { name: string; agent: AgentKind }[]
  createdAt: string
  loginStatus: LoginStatus
}

export interface CreateBotInput {
  name: string
  agent: AgentKind
  permissionMode: PermissionMode
}

export type SessionEvent =
  | { type: 'text'; text: string }
  | { type: 'turn_end' }
  | { type: 'error'; message: string }
  | { type: 'exit' }

export interface SessionEventPayload {
  botName: string
  event: SessionEvent
}

export interface MantaBridge {
  version: string
  listBots: () => Promise<BotSummary[]>
  createBot: (input: CreateBotInput) => Promise<BotSummary>
  openLogin: (botName: string) => Promise<void>
  sendMessage: (botName: string, text: string) => Promise<void>
  onSessionEvent: (callback: (payload: SessionEventPayload) => void) => () => void
}

declare global {
  interface Window {
    manta: MantaBridge
  }
}
