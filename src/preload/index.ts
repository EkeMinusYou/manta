import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { BotSummary, CreateBotInput } from '../main/bots'
import type { SessionEvent } from '../main/sessions'

export type { SessionEvent }

export interface SessionEventPayload {
  botName: string
  event: SessionEvent
}

export interface MantaApi {
  version: string
  listBots: () => Promise<BotSummary[]>
  createBot: (input: CreateBotInput) => Promise<BotSummary>
  openLogin: (botName: string) => Promise<void>
  sendMessage: (botName: string, text: string) => Promise<void>
  onSessionEvent: (callback: (payload: SessionEventPayload) => void) => () => void
}

const api: MantaApi = {
  version: '0.0.1',
  listBots: () => ipcRenderer.invoke('bots:list') as Promise<BotSummary[]>,
  createBot: (input) => ipcRenderer.invoke('bots:create', input) as Promise<BotSummary>,
  openLogin: (botName) => ipcRenderer.invoke('bots:login', botName) as Promise<void>,
  sendMessage: (botName, text) =>
    ipcRenderer.invoke('session:send', botName, text) as Promise<void>,
  onSessionEvent: (callback) => {
    const handler = (_event: IpcRendererEvent, payload: SessionEventPayload): void =>
      callback(payload)
    ipcRenderer.on('session:event', handler)
    return () => ipcRenderer.removeListener('session:event', handler)
  }
}

if (process.contextIsolated) {
  contextBridge.exposeInMainWorld('manta', api)
}
