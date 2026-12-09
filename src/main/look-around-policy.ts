/**
 * What a look-around run may do: read. Enforced where tools are called
 * and where Manta's own commands are answered, never by asking the
 * model. Anything not listed is refused. A port of Orca's
 * bot-look-around-policy.ts with Manta's CLI grammar in place of
 * Orca's: the reads are `./manta orchestration …` / `./manta bot …`
 * commands plus `gh` and `git` reads. Manta has no connectors, so
 * Orca's connector-verb and orchestration-RPC gates have no
 * counterpart; the RPC-side gate is the suggest gate in look-around.ts.
 */
import {
  chainParts,
  characterRefusal,
  shellSyntaxRefusal,
  TRAILING_REDIRECT,
  trimBlanks,
  unwrapShell,
  words
} from './look-around-shell-syntax'

export const LOOK_AROUND_REFUSAL =
  'Looking around can only read. Suggest this as a next step instead.'

/** Read-only commands, by program then subcommand words; the subcommand must come first. */
const READ_COMMANDS: Record<string, readonly (readonly string[])[]> = {
  manta: [
    ['orchestration', 'item-list'],
    ['orchestration', 'item-show'],
    ['orchestration', 'worker-list'],
    ['orchestration', 'worker-read'],
    ['orchestration', 'automation-list'],
    ['orchestration', 'gate-list'],
    ['bot', 'suggest'],
    ['bot', 'look-around']
  ],
  gh: [
    ['pr', 'view'],
    ['pr', 'list'],
    ['pr', 'checks'],
    ['pr', 'diff'],
    ['issue', 'view'],
    ['issue', 'list'],
    ['run', 'view'],
    ['run', 'list']
  ],
  git: [['log'], ['show'], ['diff'], ['status'], ['branch'], ['rev-parse'], ['ls-files']]
}

/** Arguments that make an otherwise-read command write, run something, or send something. */
const REFUSED_ARGUMENTS: Record<string, (word: string) => boolean> = {
  // Manta's read commands take no argument that writes; `bot look-around`
  // only shows (the setter is a separate command, not in the read list).
  manta: () => false,
  // Bundled short flags (`-iXPOST`, `-if`) count: any single-dash word naming X, f or F.
  gh: (word) => /^--(method|input|field|raw-field)/.test(word) || /^-[^-]*[XfF]/.test(word),
  // Output files, external programs, and pathspec magic.
  git: (word) =>
    word.startsWith('-c') ||
    /^-[^-]*o/.test(word) ||
    /^--(output|exec|ext-diff|textconv|upload-pack|receive-pack)/.test(word) ||
    word.startsWith(':')
}

/** The only repo values gh may take: `owner/repo`, or `github.com/owner/repo`. */
const GITHUB_REPO = /^(?:github\.com\/)?[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/
/** The only URLs gh may take. */
const GITHUB_URL = /^https:\/\/github\.com\//

/** gh reads only github.com, by allow-list: any other repo or URL is a host gh would contact. */
function ghStaysOnGitHub(args: readonly string[]): boolean {
  return args.every((word, index) => {
    const previous = args[index - 1]
    if (previous === '-R' || previous === '--repo') {
      return GITHUB_REPO.test(word)
    }
    if (word.startsWith('--repo=')) {
      return GITHUB_REPO.test(word.slice('--repo='.length))
    }
    // `--web`/`--web=<bool>` opens a browser on the owner's machine; `-Rhost/o/r` or a bundle hides a value.
    if (word === '--web' || word.startsWith('--web=') || (/^-[^-]*[Rw]/.test(word) && word !== '-R')) {
      return false
    }
    return !word.includes('://') || GITHUB_URL.test(word)
  })
}

/** `git branch` only lists: with these, or none. */
const GIT_BRANCH_LISTING: ReadonlySet<string> = new Set(['-a', '-r', '--all', '--remotes'])

function notARead(what: string): string {
  return `Looking around can only read: ${what}. Suggest this as a next step instead.`
}

/** Why one part of a chain is not a read the run may make, or null when it is. */
function partRefusal(part: string): string | null {
  const read = part.replace(TRAILING_REDIRECT, '')
  const parsed = words(read)
  if (!parsed) {
    return shellSyntaxRefusal(read)
  }
  if (parsed.length === 0) {
    return notARead('an empty command runs nothing')
  }
  const [rawProgram, ...rest] = parsed.map((word) => word.text)
  // The bot's own CLI is `./manta` from its preamble (a bare `manta` reads
  // the same); every other program must be a bare name, so PATH picks the
  // real program, not `./gh` or `node_modules/.bin/git`.
  const program = rawProgram === './manta' || rawProgram === 'manta' ? 'manta' : rawProgram
  const allowed = Object.hasOwn(READ_COMMANDS, program) ? READ_COMMANDS[program] : undefined
  const path = allowed?.find((candidate) => candidate.every((word, index) => rest[index] === word))
  if (!path) {
    const end = rest.findIndex((word) => !/^[a-z][a-z-]*$/.test(word))
    const subcommand = rest.slice(0, Math.min(3, end === -1 ? 3 : end))
    return notARead(`"${[program, ...subcommand].join(' ')}" isn't a read`)
  }
  const name = [program, ...path].join(' ')
  const args = rest.slice(path.length)
  const refused = args.find((word) => REFUSED_ARGUMENTS[program]?.(word) === true)
  if (refused !== undefined) {
    const label = refused.startsWith('--') ? refused.split('=', 1)[0] : refused
    return notARead(`"${label}" makes "${name}" more than a read`)
  }
  if (program === 'gh' && !ghStaysOnGitHub(args)) {
    return notARead(`"${name}" may only read github.com, without --web`)
  }
  if (path[0] === 'branch' && !args.every((word) => GIT_BRANCH_LISTING.has(word))) {
    return notARead('"git branch" may only list branches')
  }
  return null
}

/** Why a shell command is not reads the run may make, or null when it is: each part of a chain is
 *  held to the same rules, and one refused part refuses the whole command. */
export function lookAroundCommandRefusal(command: string): string | null {
  const unwrapped = unwrapShell(command)
  const characters = characterRefusal(unwrapped)
  if (characters !== null) {
    return characters
  }
  const parts = chainParts(unwrapped)
  for (const part of parts) {
    const refusal = partRefusal(part)
    if (refusal !== null) {
      return parts.length > 1 ? `${refusal} Refused part: ${part || '(empty)'}` : refusal
    }
  }
  return null
}

/** Whether a shell command is reads the run may make. */
export function lookAroundCommandAllowed(command: string): boolean {
  return lookAroundCommandRefusal(command) === null
}

/** Claude tools that only read, or only look up other tools. */
const READ_TOOLS: ReadonlySet<string> = new Set([
  'Read',
  'Grep',
  'Glob',
  'LS',
  'TodoWrite',
  'ToolSearch'
])

export type LookAroundToolDecision = { decision: 'allow' } | { decision: 'deny'; reason: string }

/** The one answer to a shell command, for Claude's shell tool and Codex's approvals alike. */
export function lookAroundShellDecision(command: unknown): LookAroundToolDecision {
  const refusal =
    typeof command === 'string' ? lookAroundCommandRefusal(command) : notARead('the command is missing')
  return refusal !== null ? { decision: 'deny', reason: refusal } : { decision: 'allow' }
}

/** Claude's tool answer during a look: an explicit allow, so a read never waits on a prompt
 *  nobody sees; a refusal names what was refused, so the model doesn't retry variants of it. */
export function lookAroundToolDecision(toolName: string, input: unknown): LookAroundToolDecision {
  if (READ_TOOLS.has(toolName)) {
    return { decision: 'allow' }
  }
  if (
    toolName === 'Bash' &&
    typeof input === 'object' &&
    input !== null &&
    'command' in input
  ) {
    return lookAroundShellDecision((input as { command: unknown }).command)
  }
  // MCP tools, writes, web fetches, subagents and anything new.
  return {
    decision: 'deny',
    reason: `Looking around can only read: the ${toolName} tool isn't allowed. Reads run through Read, Grep, Glob or Bash; suggest anything else as a next step instead.`
  }
}

/** A second guard for Claude: tools the CLI never offers this run. */
export const LOOK_AROUND_DISALLOWED_TOOLS = [
  'Write',
  'Edit',
  'MultiEdit',
  'NotebookEdit',
  'WebFetch',
  'WebSearch',
  'Task',
  'Agent'
] as const

/** Trim helper re-exported for the runner's prompt/CLI layers. */
export { trimBlanks }
