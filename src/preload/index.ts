import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { BotSummary, CreateBotInput } from '../main/bots'
import type { LoginEvent } from '../main/login'
import type { ApprovalDecision, SessionEvent } from '../main/sessions'

export type { ApprovalDecision, LoginEvent, SessionEvent }

export interface SessionEventPayload {
  botName: string
  event: SessionEvent
}

export interface LoginEventPayload {
  botName: string
  event: LoginEvent
}

export interface MantaApi {
  version: string
  listBots: () => Promise<BotSummary[]>
  createBot: (input: CreateBotInput) => Promise<BotSummary>
  startLogin: (botName: string) => Promise<void>
  sendLoginInput: (botName: string, text: string) => Promise<void>
  cancelLogin: (botName: string) => Promise<void>
  sendMessage: (botName: string, text: string) => Promise<void>
  respondApproval: (
    botName: string,
    requestId: string,
    decision: ApprovalDecision
  ) => Promise<void>
  onSessionEvent: (callback: (payload: SessionEventPayload) => void) => () => void
  onLoginEvent: (callback: (payload: LoginEventPayload) => void) => () => void
}

const api: MantaApi = {
  version: '0.0.1',
  listBots: () => ipcRenderer.invoke('bots:list') as Promise<BotSummary[]>,
  createBot: (input) => ipcRenderer.invoke('bots:create', input) as Promise<BotSummary>,
  startLogin: (botName) => ipcRenderer.invoke('bots:login', botName) as Promise<void>,
  sendLoginInput: (botName, text) =>
    ipcRenderer.invoke('bots:loginInput', botName, text) as Promise<void>,
  cancelLogin: (botName) => ipcRenderer.invoke('bots:loginCancel', botName) as Promise<void>,
  sendMessage: (botName, text) =>
    ipcRenderer.invoke('session:send', botName, text) as Promise<void>,
  respondApproval: (botName, requestId, decision) =>
    ipcRenderer.invoke('session:approval', botName, requestId, decision) as Promise<void>,
  onSessionEvent: (callback) => {
    const handler = (_event: IpcRendererEvent, payload: SessionEventPayload): void =>
      callback(payload)
    ipcRenderer.on('session:event', handler)
    return () => ipcRenderer.removeListener('session:event', handler)
  },
  onLoginEvent: (callback) => {
    const handler = (_event: IpcRendererEvent, payload: LoginEventPayload): void =>
      callback(payload)
    ipcRenderer.on('login:event', handler)
    return () => ipcRenderer.removeListener('login:event', handler)
  }
}

if (process.contextIsolated) {
  contextBridge.exposeInMainWorld('manta', api)
}
