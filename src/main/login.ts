import { execFile } from 'node:child_process'
import { chmodSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { resolveAgentBinary } from './agents'
import { botAccountDir, type AgentKind, type BotDefinition } from './bots'

const LOGIN_COMMAND: Record<AgentKind, string> = {
  'claude-code': 'login',
  codex: 'login'
}

const AGENT_LABEL: Record<AgentKind, string> = {
  'claude-code': 'Claude Code',
  codex: 'Codex'
}

/** Single-quote a value for safe use inside the generated shell script. */
function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`
}

/**
 * Open the bot's interactive login in a macOS Terminal window.
 *
 * Login is inherently interactive (browser OAuth / device code), and it is
 * the owner's one-time act per bot by design, so Manta does not perform it
 * itself: it only opens a Terminal that already has the bot's account folder
 * exported (CLAUDE_CONFIG_DIR / CODEX_HOME) and runs the agent's own login
 * command there. The user completes the sign-in in the browser; the
 * credentials land in the bot's own account folder, never in Manta.
 *
 * The script ends with `exec "$SHELL" -l` so the window stays open as an
 * interactive shell after the login step, whatever the Terminal profile's
 * "close on exit" setting is. The absolute binary path is used so the login
 * does not depend on the Terminal shell's PATH.
 */
export function openLoginTerminal(bot: BotDefinition): Promise<void> {
  const binary = resolveAgentBinary(bot.agent)
  if (!binary) {
    throw new Error(
      `${AGENT_LABEL[bot.agent]} was not found on this machine, so the login cannot be opened.`
    )
  }
  const envVar = bot.agent === 'claude-code' ? 'CLAUDE_CONFIG_DIR' : 'CODEX_HOME'
  const accountDir = botAccountDir(bot.name)
  const scriptPath = join(tmpdir(), `manta-login-${bot.name}-${Date.now()}.sh`)
  const lines = [
    '#!/bin/zsh',
    `# Manta login helper for bot ${shellQuote(bot.name)} (${AGENT_LABEL[bot.agent]}).`,
    '# This only exports the bot\'s own account folder and starts the agent\'s',
    '# own interactive login. Complete the sign-in yourself in the browser.',
    `export ${envVar}=${shellQuote(accountDir)}`,
    `echo "Logging in bot '${bot.name}' (${AGENT_LABEL[bot.agent]})..."`,
    'echo "Complete the sign-in in your browser. Manta never sees your credentials."',
    `${shellQuote(binary)} ${LOGIN_COMMAND[bot.agent]} || echo "Hint: if 'login' is not supported by this version, run the agent interactively and sign in from there (Claude Code: type /login)."`,
    'echo ""',
    'echo "Login step finished. Close this window, then press the refresh button in Manta to re-check the login state."',
    'exec "$SHELL" -l'
  ]
  writeFileSync(scriptPath, lines.join('\n') + '\n', { mode: 0o700 })
  chmodSync(scriptPath, 0o700)
  return new Promise((resolve, reject) => {
    execFile('open', ['-a', 'Terminal', scriptPath], (error) => {
      if (error) reject(new Error(`Could not open Terminal for login: ${error.message}`))
      else resolve()
    })
  })
}
