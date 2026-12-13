import { closeSync, constants, fstatSync, openSync, readFileSync, readdirSync, realpathSync, lstatSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { ASCII_CONTROLS } from './ascii-controls'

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
  /** Only the trusted file worker may read dependency code at exact shipped paths. */
  staging?: boolean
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
    guards += `(allow file-read-metadata (path-ancestors (param "EXT${index}")))\n`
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

function seatbeltParam(param: string): string {
  if (!/^[A-Z][A-Z0-9_]*$/.test(param)) {
    throw new Error(`Invalid Seatbelt parameter name: ${param}`)
  }
  return param
}

/**
 * Read/write guards for owner-registered WRITABLE external
 * directories (issue #99): inserted at the same before-the-secret-
 * denies position as the read guards, so the profile's secret-path
 * denies still win over these allows. Read-only external
 * directories never get a writable guard (and never reach the
 * shell profile at all).
 */
export function externalWritableGuards(params: readonly string[]): string {
  let guards = ''
  for (const param of params) {
    seatbeltParam(param)
    guards += `(allow file-read-metadata (path-ancestors (param "${param}")))\n`
    guards += `(allow file-read* file-write* (subpath (param "${param}")))\n`
  }
  return guards
}

/** Mixed reader guards: read for every external root, write only where writable. */
export function externalAccessGuards(
  entries: readonly { param: string; writable: boolean }[]
): string {
  let guards = ''
  for (const entry of entries) {
    seatbeltParam(entry.param)
    guards += `(allow file-read-metadata (path-ancestors (param "${entry.param}")))\n`
    guards += `(allow file-read* (subpath (param "${entry.param}")))\n`
    if (entry.writable) {
      guards += `(allow file-write* (subpath (param "${entry.param}")))\n`
    }
  }
  return guards
}

/** Write denies for the read-only subset of a mixed external list. */
export function externalWriteDeniesFor(params: readonly string[]): string[] {
  return params.map(
    (param) => `(deny file-write* (subpath (param "${seatbeltParam(param)}")))`
  )
}

// Only these shipped paths collide with the name filters. Anchor both ends
// relative to ROOT, never a cache, an external read root or an arbitrary
// node_modules subtree. A directory match grants nothing to its children.
const moduleSuffix = '[.](d[.])?m?[jt]s([.]map)?'
const field = '(one-time-password-field|password-toggle-field)'
const metadata = '(package[.]json|LICENSE|license|README[.]md|readme[.]md|CHANGELOG[.]md)'
const sdk = '@anthropic-ai/sdk/(src/)?'
const organization = sdk + 'resources/(beta/)?organization/'
const github = [
  '(@anthropic-ai/sdk|@ungap/structured-clone|(@electron/(asar|universal)|dir-compare|filelist|glob)/node_modules/balanced-match|',
  'call-bind-apply-helpers|call-bound|define-data-property|define-properties|dunder-proto|es-define-property|es-errors|es-object-atoms|',
  'fast-uri|function-bind|get-intrinsic|get-proto|gopd|has-property-descriptors|has-symbols|has-tostringtag|hasown|json-schema-traverse|math-intrinsics|minimist|object-inspect|plist|pump|qs|side-channel(-list|-map|-weakmap)?|sumchecker|zod-to-json-schema)'
].join('')
const dependencyPatterns = [
  '(js-tokens|(comma|space)-separated-tokens)(/(' + metadata + '|index' + moduleSuffix + '))?',
  'micromark-util-subtokenize(/(' + metadata + '|dev|(dev/)?(lib|index' + moduleSuffix + '|lib/splice-buffer' + moduleSuffix + ')))?',
  '@radix-ui/react-' + field + '(/(' + metadata + '|dist|src|(src|dist)/index' + moduleSuffix + '|src/' + field + '([.]test)?[.]tsx))?',
  'radix-ui/(src|dist)/unstable/' + field + moduleSuffix,
  sdk + '(core|lib|resources/beta/vaults)/credentials' + moduleSuffix,
  sdk + 'lib/credentials(/(credential-chain|identity-token|oidc-federation|token-cache|types|user-oauth)' + moduleSuffix + ')?',
  organization + '(api-keys|(workspaces/)?service-accounts|service-accounts/(index|service-accounts|workspaces))' + moduleSuffix,
  organization + 'service-accounts',
  '(@babel/generator/lib/token-map|@modelcontextprotocol/sdk/dist/(cjs|esm)/server/auth/handlers/token|caniuse-lite/data/features/(credential-management|passwordrules)|jose/dist/(types|webapi)/key/generate_secret)' + moduleSuffix,
  '(micromark/(dev/)?lib/create-tokenizer|postcss/lib/tokenize|typescript/dist/enums/tokenFlags([.]enum)?|yargs-parser/build/lib/tokenize-arg-string)' + moduleSuffix,
  'oniguruma-parser/dist/tokenizer(/tokenize' + moduleSuffix + ')?',
  '(electron-publish/out/s3/awsCredentials|(electron-updater/node_modules/)?builder-util-runtime/out/CancellationToken)' + moduleSuffix,
  '@modelcontextprotocol/sdk/dist/(cjs|esm)/examples/client/simpleClientCredentials' + moduleSuffix,
  'node-gyp/gyp/pylib/packaging/_tokenizer[.]py',
  'app-builder-lib/certs/root_certs[.]keychain',
  '(fast-uri|sprintf-js/dist|unzipper)/[.]gitattributes',
  '(sanitize-filename|truncate-utf8-bytes|utf8-byte-length)/[.]gitmodules',
  '(node-gyp/node_modules/)?undici/lib/llhttp/[.]gitkeep',
  github + '/[.]github(/(workflows(/(build|ci|lock-threads|node[.]js|package-manager-ci|publish|release)[.]yml)?|CR_logotype-full-color[.]png|FUNDING[.]yml|SECURITY[.]md|THREAT_MODEL[.]md|dependabot[.]yml|logo[.]svg))?'
]
export const dependencyPath = new RegExp('^node_modules/(' + dependencyPatterns.join('|') + ')$')

// These are predicates on the deny rule, not late allows. Link, content,
// external-write and host-record guards remain unconditional.
const exceptions = dependencyPatterns.map(pattern =>
  `(require-not (regex (string-append "^" (regex-quote (param "ROOT")) "/node_modules/${pattern}$")))`
).join('\n    ')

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
  (require-all
    (require-any
      (regex #"/\.(env|git|ssh|aws|gnupg|config|docker|npmrc|netrc|pypirc|opencode|manta-opencode|claude|codex|kube|azure)")
      (regex #"/[^/]*(secret|credential|password|token|private[-_]?key|\.env|\.pem|\.p12|\.pfx|\.key|\.jks|\.kdbx)")
      (regex #"/(id_(rsa|ecdsa|ed25519|dsa)|auth\.json|bot\.json|session\.json|conversation\.jsonl)")
      (regex #"/(api[-_]?key|service[-_]?account|keychain|kubeconfig|passwd|oauth|\.local/|\.manta/[^/]+/accounts/)")
      (regex #"/[^/]*\.(keystore|keytab|der|crt|cer|mobileprovision|sqlite3?|db|tfstate|tfvars)(/|$)"))
    (require-not (regex #"^/opt/homebrew/lib/node_modules/npm/node_modules/postcss-selector-parser/dist/(tokenize|tokenTypes)[.]js$"))
    (require-not (literal (string-append (param "ROOT") "/src/main/keychain.ts")))
    ${options.staging ? exceptions.replaceAll('(param "ROOT")', '(string-append (param "TEMP") "/tree")') +
      '\n    (require-not (literal (string-append (param "TEMP") "/tree/src/main/keychain.ts")))' : ''}
    ${exceptions}))
; The TypeScript adapter stays read-only and subject to the content guards.
; npm may unpack the bundled cert store but cannot read keychain data.
(deny file-write* (literal (string-append (param "ROOT") "/src/main/keychain.ts")))
(deny file-read-data file-map-executable (literal (string-append (param "ROOT") "/node_modules/app-builder-lib/certs/root_certs.keychain")))
(deny file-link)
${options.allowNetwork ? '(allow network-outbound (remote ip "*:*") (literal "/private/var/run/mDNSResponder"))\n(allow file-read-metadata (literal "/var"))' : '(deny network*)'}
${options.allowSymlinkCreate ? '' : '(deny file-write-create (vnode-type SYMLINK))\n'}
(deny file-read* file-write* file-map-executable
  (subpath (string-append (param "ROOT") "/.manta")))
`
}

// Protect recognizable keys even under an ordinary filename. Inspect small
// regular files only, without following links. Never put contents in argv.
function hasKey(file: string, root: string, code: boolean): boolean {
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stat = fstatSync(fd)
    if (!stat.isFile() || stat.nlink !== 1 || realpathSync.native(file) !== file) throw new Error()
    const bytes = readFileSync(fd)
    if (bytes.includes(0)) return code
    // A base64 SHA-512 digest in the npm lock can contain an incidental
    // case-insensitive "ASIA" match. Keep scanning every other field.
    const raw = bytes.toString()
    // Never suppress a canonical AWS identifier, even in a digest.
    if (/(?:AKIA|ASIA)[A-Z0-9]{16}/.test(raw)) return true
    const text = file === join(root, 'package-lock.json')
      ? raw.replace(/^ *"integrity": "sha512-[A-Za-z0-9+/]{86}==",?$/gm, '')
      : raw
    return /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----|(?:AKIA|ASIA)[A-Z0-9]{16}|(?:gh[pousr]_|github_pat_|sk-|xox[baprs]-)[\w-]{16,}/i.test(text)
  } finally {
    closeSync(fd)
  }
}

function checkTree(path: string, device: number, protectedFiles: Set<string>, root: string, scan = true): void {
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    const file = join(path, entry.name)
    if (protectedFiles.has(file)) continue
    const stat = lstatSync(file)
    if (stat.dev !== device || (!stat.isSymbolicLink() && !stat.isDirectory() &&
        (!stat.isFile() || stat.nlink !== 1))) throw new Error('Unsafe workspace')
    // The profile covers canonical spellings, including paths created later.
    const relative = root ? file.slice(root.length + 1) : ''
    const shipped = dependencyPath.test(relative)
    const code = shipped || relative === 'src/main/keychain.ts'
    if (!shipped && /^(?:\.(?:env|git|ssh|aws|gnupg|config|docker|npmrc|netrc|pypirc|opencode|manta-opencode|claude|codex|kube|azure)|id_(?:rsa|ecdsa|ed25519|dsa)|auth\.json$)|secret|credential|password|token|api[-_]?key|\.(?:pem|key|pfx|p12)$/i.test(entry.name)) {
      // Preserve protected mixed-case aliases even on case-sensitive volumes.
      if (entry.name !== entry.name.toLowerCase() || /api[-_]?key/i.test(entry.name)) protectedFiles.add(file)
      continue
    }
    if (stat.isDirectory()) {
      checkTree(file, device, protectedFiles, root, scan && entry.name !== 'node_modules')
    } else if ((scan || shipped) && stat.isFile() &&
               relative !== 'node_modules/app-builder-lib/certs/root_certs.keychain') {
      if (stat.size > 1024 * 1024 ? code : hasKey(file, root, code && !relative.endsWith('.png'))) {
        protectedFiles.add(file)
      }
    }
  }
}

// Setup executes an owner command against the actual tree (with
// network allowed), so it keeps this content scan on top of the
// name rules already in the profile: content hits and mixed-case
// aliases get additional literal denies. The Workspace access
// tools deliberately do not scan file contents; their only
// protections are the profile's name-based protected paths, the
// trusted worker's link checks, and no network. Publication-side
// content checks (host commits, local integration) live in
// worker-content.ts and are owned by that boundary, not this one.
export function workspacePathGuards(roots: string[], protectedFiles = new Set<string>()) {
  for (const path of roots) checkTree(path, lstatSync(path).dev, protectedFiles, path === roots[0] ? path : '')
  const parents = new Set<string>()
  const guards: string[] = []
  for (const file of protectedFiles) {
    if (file.search(ASCII_CONTROLS) >= 0) throw new Error('Setup: unsupported protected path')
    guards.push(`(deny file-read* file-write* file-map-executable (subpath ${JSON.stringify(file)}))`)
    for (let parent = dirname(file); !roots.includes(parent) && dirname(parent) !== parent; parent = dirname(parent)) {
      parents.add(parent)
    }
  }
  for (const parent of parents) guards.push(`(deny file-write-unlink (literal ${JSON.stringify(parent)}))`)
  return { guards }
}
