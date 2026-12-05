import { contextBridge, ipcRenderer } from 'electron'
import type { BotDefinition, CreateBotInput } from '../main/bots'

export interface MantaApi {
  version: string
  listBots: () => Promise<BotDefinition[]>
  createBot: (input: CreateBotInput) => Promise<BotDefinition>
}

const api: MantaApi = {
  version: '0.0.1',
  listBots: () => ipcRenderer.invoke('bots:list') as Promise<BotDefinition[]>,
  createBot: (input) => ipcRenderer.invoke('bots:create', input) as Promise<BotDefinition>
}

if (process.contextIsolated) {
  contextBridge.exposeInMainWorld('manta', api)
}
