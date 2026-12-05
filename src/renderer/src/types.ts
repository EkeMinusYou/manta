export type AgentKind = 'claude-code' | 'codex'
export type PermissionMode = 'ask' | 'full'

export interface BotSummary {
  name: string
  agent: AgentKind
  permissionMode: PermissionMode
  projects: { path: string }[]
  defaultProject: string | null
  workers: { name: string; agent: AgentKind }[]
  createdAt: string
}

export interface CreateBotInput {
  name: string
  agent: AgentKind
  permissionMode: PermissionMode
}

export interface MantaBridge {
  version: string
  listBots: () => Promise<BotSummary[]>
  createBot: (input: CreateBotInput) => Promise<BotSummary>
}

declare global {
  interface Window {
    manta: MantaBridge
  }
}
