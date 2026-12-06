import { app, BrowserWindow, ipcMain, shell } from 'electron'
import { join } from 'node:path'
import {
  createAccount,
  deleteAccount,
  listAccounts,
  type AccountSummary,
  type CreateAccountInput
} from './accounts'
import { getLoginStatus } from './auth'
import {
  createBot,
  listBots,
  updateBotAccount,
  type BotSummary,
  type CreateBotInput
} from './bots'
import { loadJournal, type JournalMessage } from './journal'
import { LoginManager, type LoginTarget } from './login'
import { loadPermissionRules, removePermissionRule, type PermissionRule } from './permissions'
import {
  SessionManager,
  type ApprovalDecision,
  type QuestionAnswers
} from './sessions'

const sessions = new SessionManager((botName, event) => {
  for (const window of BrowserWindow.getAllWindows()) {
    window.webContents.send('session:event', { botName, event })
  }
})

const logins = new LoginManager((target, event) => {
  for (const window of BrowserWindow.getAllWindows()) {
    window.webContents.send('login:event', { account: target, event })
  }
})

function findBot(botName: string) {
  const bot = listBots().find((candidate) => candidate.name === botName)
  if (!bot) throw new Error(`Unknown bot: ${botName}`)
  return bot
}

function botTarget(botName: string): LoginTarget {
  const bot = findBot(botName)
  return { provider: bot.agent, name: bot.account }
}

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
  // credential files inside each account's folder. A bot's status is the
  // status of the account it references.
  ipcMain.handle('bots:list', (): BotSummary[] =>
    listBots().map((bot) => ({ ...bot, loginStatus: getLoginStatus(bot.agent, bot.account) }))
  )
  ipcMain.handle('bots:create', (_event, input: CreateBotInput) => createBot(input))
  // The persisted conversation, read back from the bot's journal so the
  // chat survives app restarts.
  ipcMain.handle('bots:history', (_event, botName: string): JournalMessage[] => {
    findBot(botName)
    return loadJournal(botName)
  })
  ipcMain.handle('bots:setAccount', (_event, botName: string, accountName: string) => {
    const bot = updateBotAccount(botName, accountName)
    // The live session still runs with the old account's environment.
    sessions.disposeBot(botName)
    return { ...bot, loginStatus: getLoginStatus(bot.agent, bot.account) }
  })
  // Bot-scoped login handlers are a shortcut for "log in to this bot's
  // account"; the account-scoped handlers below are the primary surface.
  ipcMain.handle('bots:login', (_event, botName: string) => {
    logins.startForBot(findBot(botName))
  })
  ipcMain.handle('bots:loginInput', (_event, botName: string, text: string) => {
    logins.sendInput(botTarget(botName), text)
  })
  ipcMain.handle('bots:loginCancel', (_event, botName: string) => {
    logins.cancel(botTarget(botName))
  })
  ipcMain.handle('accounts:list', (): AccountSummary[] =>
    listAccounts().map((account) => ({
      ...account,
      loginStatus: getLoginStatus(account.provider, account.name)
    }))
  )
  ipcMain.handle('accounts:create', (_event, input: CreateAccountInput): AccountSummary => {
    const account = createAccount(input)
    return { ...account, loginStatus: getLoginStatus(account.provider, account.name) }
  })
  ipcMain.handle('accounts:delete', (_event, target: LoginTarget) => {
    deleteAccount(target.provider, target.name)
  })
  ipcMain.handle('accounts:login', (_event, target: LoginTarget) => {
    logins.start(target)
  })
  ipcMain.handle('accounts:loginInput', (_event, target: LoginTarget, text: string) => {
    logins.sendInput(target, text)
  })
  ipcMain.handle('accounts:loginCancel', (_event, target: LoginTarget) => {
    logins.cancel(target)
  })
  // Antigravity's PTY login: terminal input and resizes from the
  // renderer's terminal view (the pipe-based providers use loginInput).
  ipcMain.handle('accounts:loginPtyInput', (_event, target: LoginTarget, data: string) => {
    logins.sendPtyInput(target, data)
  })
  ipcMain.handle(
    'accounts:loginPtyResize',
    (_event, target: LoginTarget, cols: number, rows: number) => {
      logins.resizePty(target, cols, rows)
    }
  )
  ipcMain.handle('session:send', (_event, botName: string, text: string) => {
    sessions.send(findBot(botName), text)
  })
  ipcMain.handle('session:stop', (_event, botName: string) => {
    sessions.stop(findBot(botName))
  })
  ipcMain.handle('session:removeQueued', (_event, botName: string, index: number) => {
    sessions.removeQueued(findBot(botName), index)
  })
  ipcMain.handle('session:releaseQueue', (_event, botName: string) => {
    sessions.releaseQueue(findBot(botName))
  })
  ipcMain.handle(
    'session:approval',
    (_event, botName: string, requestId: string, decision: ApprovalDecision) => {
      sessions.respondApproval(
        findBot(botName),
        requestId,
        decision === 'allow' || decision === 'allow_always' ? decision : 'deny'
      )
    }
  )
  ipcMain.handle(
    'session:question',
    (_event, botName: string, requestId: string, answers: QuestionAnswers) => {
      sessions.respondQuestion(findBot(botName), requestId, answers)
    }
  )
  ipcMain.handle('session:dismissQuestion', (_event, botName: string, requestId: string) => {
    sessions.dismissQuestion(findBot(botName), requestId)
  })
  // The bot's stored always-allow rules (permissions.json), for the
  // chat's rules bar: list them, and revoke one by index.
  ipcMain.handle('bots:permissionRules', (_event, botName: string): PermissionRule[] => {
    findBot(botName)
    return loadPermissionRules(botName)
  })
  ipcMain.handle(
    'bots:revokePermissionRule',
    (_event, botName: string, index: number): PermissionRule[] => {
      findBot(botName)
      return removePermissionRule(botName, index)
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
