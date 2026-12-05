import { contextBridge } from 'electron'

export interface MantaApi {
  version: string
}

const api: MantaApi = {
  version: '0.0.1'
}

if (process.contextIsolated) {
  contextBridge.exposeInMainWorld('manta', api)
}
