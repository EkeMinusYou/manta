import { app, BrowserWindow, ipcMain, shell } from 'electron'
import { join } from 'node:path'
import { getLoginStatus } from './auth'
import { createBot, listBots, type BotSummary, type CreateBotInput } from './bots'
import { LoginManager } from './login'
import { SessionManager, type ApprovalDecision } from './sessions'

const sessions = new SessionManager((botName, event) => {
  for (const window of BrowserWindow.getAllWindows()) {
    window.webContents.send('session:event', { botName, event })
  }
})

const logins = new LoginManager((botName, event) => {
  for (const window of BrowserWindow.getAllWindows()) {
    window.webContents.send('login:event', { botName, event })
  }
})

function createWindow(): void {
  const mainWindow = new BrowserWindow({
    width: 1100,
    height: 760,
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false
    }
  })

  mainWindow.on('ready-to-show', () => {
    mainWindow.show()
  })

  mainWindow.webContents.setWindowOpenHandler((details) => {
    void shell.openExternal(details.url)
    return { action: 'deny' }
  })

  if (process.env['ELECTRON_RENDERER_URL']) {
    void mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    void mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

void app.whenReady().then(() => {
  // Login state is judged in the main process at list time, from the
  // credential files inside each bot's own account folder.
  ipcMain.handle('bots:list', (): BotSummary[] =>
    listBots().map((bot) => ({ ...bot, loginStatus: getLoginStatus(bot.agent, bot.name) }))
  )
  ipcMain.handle('bots:create', (_event, input: CreateBotInput) => createBot(input))
  ipcMain.handle('bots:login', (_event, botName: string) => {
    const bot = listBots().find((candidate) => candidate.name === botName)
    if (!bot) throw new Error(`Unknown bot: ${botName}`)
    logins.start(bot)
  })
  ipcMain.handle('bots:loginInput', (_event, botName: string, text: string) => {
    logins.sendInput(botName, text)
  })
  ipcMain.handle('bots:loginCancel', (_event, botName: string) => {
    logins.cancel(botName)
  })
  ipcMain.handle('session:send', (_event, botName: string, text: string) => {
    const bot = listBots().find((candidate) => candidate.name === botName)
    if (!bot) throw new Error(`Unknown bot: ${botName}`)
    sessions.send(bot, text)
  })
  ipcMain.handle(
    'session:approval',
    (_event, botName: string, requestId: string, decision: ApprovalDecision) => {
      const bot = listBots().find((candidate) => candidate.name === botName)
      if (!bot) throw new Error(`Unknown bot: ${botName}`)
      sessions.respondApproval(bot, requestId, decision === 'allow' ? 'allow' : 'deny')
    }
  )

  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('before-quit', () => {
  sessions.disposeAll()
  logins.disposeAll()
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
