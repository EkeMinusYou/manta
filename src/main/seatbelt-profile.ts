import { closeSync, constants, fstatSync, openSync, readFileSync, readdirSync, realpathSync, lstatSync } from 'node:fs'
import { dirname, join } from 'node:path'

// The macOS Seatbelt profile shared by the OpenCode Go workspace tools
// (opencode-workspace.ts) and the owner-configured worktree setup
// (worktree-setup.ts). Parameters ROOT / TEMP / BASE (and CACHE for
// setup) are supplied with sandbox-exec -D; EXT<n> guards are built by
// the callers below.
//
// Rule order matters: the caller-supplied read guards (the external
// read-only directories) sit BEFORE the secret-path denies, so a later
// allow can never re-open a denied secret path. The matching
// write denies are appended by the caller at the very end, after the
// general ROOT write allow, where a deny wins.
export interface SeatbeltProfileOptions {
  /** Allow-read guards for external directories, inserted before the secret denies. */
  readGuards?: string
  /** Setup only: the owner-configured command may fetch dependencies. */
  allowNetwork?: boolean
  /** Setup only: installers (pnpm/npm) create links inside the worktree. */
  allowSymlinkCreate?: boolean
  /** Setup only: also allow writing the persistent per-project cache home. */
  cacheWrite?: boolean
}

export function externalReadGuards(count: number): string {
  let guards = ''
  for (let index = 0; index < count; index++) {
    guards += `(allow file-read* (subpath (param "EXT${index}")))\n`
  }
  return guards
}

export function externalWriteDenies(count: number): string[] {
  const guards: string[] = []
  for (let index = 0; index < count; index++) {
    guards.push(`(deny file-write* (subpath (param "EXT${index}")))`)
  }
  return guards
}

export function seatbeltProfile(options: SeatbeltProfileOptions = {}): string {
  return String.raw`(version 1)
(deny default)
(import "dyld-support.sb")
(allow mach-bootstrap syscall* process-exec process-fork sysctl-read)
(allow file-read-metadata (path-ancestors (param "ROOT")) (path-ancestors (param "TEMP"))
  (path-ancestors "/opt/homebrew/bin") (path-ancestors "/opt/homebrew/lib/node_modules/npm"))
(allow file-read* file-map-executable
  (subpath "/System/Library") (subpath "/usr/bin") (subpath "/usr/lib")
  (subpath "/usr/share") (subpath "/bin") (subpath "/opt/homebrew/Cellar")
  (subpath "/opt/homebrew/opt") (subpath "/opt/homebrew/bin")
  (subpath "/opt/homebrew/lib/node_modules/npm")
  (literal "/private/var/select/sh") (literal "/dev/random") (literal "/dev/urandom"))
(allow file-read* file-write* file-map-executable
  (literal "/dev/null") (subpath (param "ROOT")) (subpath (param "TEMP")))
(allow file-read* (subpath (param "BASE")))
${options.readGuards ?? ''}${options.cacheWrite ? '(allow file-read* file-write* file-map-executable\n  (subpath (param "CACHE")))\n' : ''}(deny file-write* (literal (param "ROOT")))
(deny file-read* file-write* file-map-executable
  (regex #"/\.(env|git|ssh|aws|gnupg|config|docker|npmrc|netrc|pypirc|opencode|manta-opencode|claude|codex|kube|azure)")
  (regex #"/[^/]*(secret|credential|password|token|private[-_]?key|\.env|\.pem|\.p12|\.pfx|\.key|\.jks|\.kdbx)")
  (regex #"/(id_(rsa|ecdsa|ed25519|dsa)|auth\.json|bot\.json|session\.json|conversation\.jsonl)"))
(deny file-link)
${options.allowNetwork ? '(allow network-outbound (remote ip "*:*"))' : '(deny network*)'}
${options.allowSymlinkCreate ? '' : '(deny file-write-create (vnode-type SYMLINK))\n'}(deny file-read* file-write* file-map-executable
  (regex #"/(api[-_]?key|service[-_]?account|keychain|kubeconfig|passwd|oauth|\.local/|\.manta/[^/]+/accounts/)")
  (regex #"/[^/]*\.(keystore|keytab|der|crt|cer|mobileprovision|sqlite3?|db|tfstate|tfvars)(/|$)"))
(deny file-read* file-write* file-map-executable
  (subpath (string-append (param "ROOT") "/.manta")))
`
}

// Protect recognizable keys even under an ordinary filename. Inspect small
// regular files only, without following links. Never put contents in argv.
function hasKey(file: string): boolean {
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stat = fstatSync(fd)
    if (!stat.isFile() || stat.nlink !== 1 || realpathSync.native(file) !== file) throw new Error()
    const bytes = readFileSync(fd)
    return !bytes.includes(0) &&
      /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----|(?:AKIA|ASIA)[A-Z0-9]{16}|(?:gh[pousr]_|github_pat_|sk-|xox[baprs]-)[\w-]{16,}/i.test(bytes.toString())
  } finally {
    closeSync(fd)
  }
}

function checkTree(path: string, device: number, protectedFiles: Set<string>, scan = true): void {
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    const file = join(path, entry.name)
    if (protectedFiles.has(file)) continue
    const stat = lstatSync(file)
    if (stat.dev !== device || (!stat.isSymbolicLink() && !stat.isDirectory() &&
        (!stat.isFile() || stat.nlink !== 1))) throw new Error('Unsafe workspace')
    // Mirror the case-sensitive Seatbelt rules for existing mixed-case names.
    if (/^(?:\.(?:env|git|ssh|aws|gnupg|config|docker|npmrc|netrc|pypirc|opencode|manta-opencode|claude|codex|kube|azure)|id_(?:rsa|ecdsa|ed25519|dsa)|auth\.json$)|secret|credential|password|api[-_]?key|\.(?:pem|key|pfx|p12)$/i.test(entry.name)) {
      protectedFiles.add(file)
      continue
    }
    if (stat.isDirectory()) {
      checkTree(file, device, protectedFiles, scan && entry.name !== 'node_modules')
    } else if (scan && stat.isFile() && stat.size <= 1024 * 1024 && hasKey(file)) {
      protectedFiles.add(file)
    }
  }
}

// Both networked Setup and the offline tools must check aliases and
// deny recognized credentials before starting any process.
export function workspacePathGuards(roots: string[], protectedFiles = new Set<string>()) {
  for (const path of roots) checkTree(path, lstatSync(path).dev, protectedFiles)
  const parameters: string[] = []
  const guards: string[] = []
  const parents = new Set<string>()
  const isBoundary = (path: string) => roots.includes(path)
  for (const file of protectedFiles) {
    if (/[{}\n\r]/.test(file) || parameters.length >= 256) throw new Error()
    const key = 'BLOCK' + parameters.length
    parameters.push('-D', key + '=' + file)
    guards.push('(deny file-read* file-write* file-map-executable (subpath (param "' + key + '")))')
    for (let parent = dirname(file); !isBoundary(parent) && dirname(parent) !== parent; parent = dirname(parent)) parents.add(parent)
  }
  for (const parent of parents) {
    if (parameters.length >= 512) throw new Error()
    const key = 'PARENT' + parameters.length
    parameters.push('-D', key + '=' + parent)
    guards.push('(deny file-write-unlink (literal (param "' + key + '")))')
  }
  return { parameters, guards }
}
