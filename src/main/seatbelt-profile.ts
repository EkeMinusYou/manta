import { createHash } from 'node:crypto'
import { closeSync, constants, fstatSync, openSync, readFileSync, readdirSync, realpathSync, lstatSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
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
// pnpm 12.29 stages a package in a sibling directory and may stage
// individual files inside it. Keep the same exact shipped path list.
function shippedPatterns(suffix: string) {
  const sdk = '@anthropic-ai/sdk' + suffix + '/(src/)?'
  const organization = sdk + 'resources/(beta/)?organization/'
  const github = [
    '(@anthropic-ai/sdk|@ungap/structured-clone|(@electron/(asar|universal)|dir-compare|filelist|glob)/node_modules/balanced-match|',
    'call-bind-apply-helpers|call-bound|define-data-property|define-properties|dunder-proto|es-define-property|es-errors|es-object-atoms|',
    'fast-uri|function-bind|get-intrinsic|get-proto|gopd|has-property-descriptors|has-symbols|has-tostringtag|hasown|json-schema-traverse|math-intrinsics|minimist|object-inspect|plist|pump|qs|side-channel(-list|-map|-weakmap)?|sumchecker|zod-to-json-schema)'
  ].join('')
  return [
    '(js-tokens|(comma|space)-separated-tokens)' + suffix + '(/(' + metadata + '|index' + moduleSuffix + '))?',
    'micromark-util-subtokenize' + suffix + '(/(' + metadata + '|dev|(dev/)?(lib|index' + moduleSuffix + '|lib/splice-buffer' + moduleSuffix + ')))?',
    '@radix-ui/react-' + field + suffix + '(/(' + metadata + '|dist|src|(src|dist)/index' + moduleSuffix + '|src/' + field + '([.]test)?[.]tsx))?',
    'radix-ui' + suffix + '/(src|dist)/unstable/' + field + moduleSuffix,
    sdk + '(core|lib|resources/beta/vaults)/credentials' + moduleSuffix,
    sdk + 'lib/credentials(/(credential-chain|identity-token|oidc-federation|token-cache|types|user-oauth)' + moduleSuffix + ')?',
    organization + '(api-keys|(workspaces/)?service-accounts|service-accounts/(index|service-accounts|workspaces))' + moduleSuffix,
    organization + 'service-accounts',
    '(@babel/generator' + suffix + '/lib/token-map|@modelcontextprotocol/sdk' + suffix + '/dist/(cjs|esm)/server/auth/handlers/token|caniuse-lite' + suffix + '/data/features/(credential-management|passwordrules)|jose' + suffix + '/dist/(types|webapi)/key/generate_secret)' + moduleSuffix,
    '(micromark' + suffix + '/(dev/)?lib/create-tokenizer|postcss' + suffix + '/lib/tokenize|typescript' + suffix + '/dist/enums/tokenFlags([.]enum)?|yargs-parser' + suffix + '/build/lib/tokenize-arg-string)' + moduleSuffix,
    'oniguruma-parser' + suffix + '/dist/tokenizer(/tokenize' + moduleSuffix + ')?',
    '(electron-publish' + suffix + '/out/s3/awsCredentials|(electron-updater/node_modules/)?builder-util-runtime' + suffix + '/out/CancellationToken)' + moduleSuffix,
    '@modelcontextprotocol/sdk' + suffix + '/dist/(cjs|esm)/examples/client/simpleClientCredentials' + moduleSuffix,
    'node-gyp' + suffix + '/gyp/pylib/packaging/_tokenizer[.]py',
    'app-builder-lib' + suffix + '/certs/root_certs[.]keychain',
    '(fast-uri' + suffix + '|sprintf-js' + suffix + '/dist|unzipper' + suffix + ')/[.]gitattributes',
    '(sanitize-filename|truncate-utf8-bytes|utf8-byte-length)' + suffix + '/[.]gitmodules',
    '(node-gyp' + suffix + '/node_modules/)?undici' + suffix + '/lib/llhttp/[.]gitkeep',
    'balanced-match' + suffix + '/[.]github(/FUNDING[.]yml)?',
    github + suffix + '/[.]github(/(workflows(/(build|ci|lock-threads|node[.]js|package-manager-ci|publish|release)[.]yml)?|CR_logotype-full-color[.]png|FUNDING[.]yml|SECURITY[.]md|THREAT_MODEL[.]md|dependabot[.]yml|logo[.]svg))?'
  ]
}
const dependencyPatterns = shippedPatterns('')
const packageStage = '_pacquet-stage_[0-9]+_[0-9]+_[0-9]+'
// Only Setup creates these transient paths. Their data stays unreadable
// until pnpm renames the package into the normal, checked layout.
// pnpm stages whole packages (stage suffix on the package name) and
// individual files inside a normal package directory (stage suffix
// only on the file), so both pattern shapes are included here —
// Setup only, never the Workspace profile.
const setupStages = [...shippedPatterns(''), ...shippedPatterns(packageStage)].map(pattern =>
  `(require-not (regex (string-append "^" (regex-quote (param "ROOT")) "/node_modules/[.]pnpm/[^/]+/node_modules/${pattern}(${packageStage})?$")))`
).join('\n    ')
// pnpm installs the same package files under
// node_modules/.pnpm/<id>/node_modules/<pkg>/... (with the top-level
// package name as a symlink into the store), so every shipped-path
// exception must accept that optional prefix as well as the flat
// npm layout. The id segment is one path component
// (`name@version`, scoped names joined with `+`).
const pnpmPrefix = '([.]pnpm/[^/]+/node_modules/)?'
export const dependencyPath = new RegExp('^node_modules/' + pnpmPrefix + '(' + dependencyPatterns.join('|') + ')$')

// The package name encoded in a pnpm store id segment
// (`<name>@<version>[_<peer>@<version>...]`; scoped names join
// scope and package with `+`). Only the name matters here.
export function pnpmStorePackage(id: string): string {
  const at = id.indexOf('@', id.startsWith('@') ? 1 : 0)
  const named = at > 0 ? id.slice(0, at) : id
  return named.replace('+', '/')
}

// True when `relative` is a store-id directory whose package path
// is a shipped-dependency path. The id directory itself matches
// no shipped pattern (the pattern needs the package segment after
// it), yet traversals must pass through it to reach the shipped
// files below: an id whose encoded package is NOT shipped gets
// no exemption, so this never widens protection to arbitrary
// store subtrees.
export function storeLeadsToShipped(relative: string): boolean {
  const match = /^node_modules\/\.pnpm\/([^/]+)$/.exec(relative)
  return !!match && dependencyPath.test(`${relative}/node_modules/${pnpmStorePackage(match[1])}`)
}

// Legitimate pnpm store parents of the shipped paths above: the
// id directory itself (and its node_modules child, plus the scope
// directory for scoped packages) matches no shipped pattern, yet
// sits on every path to the shipped files below it — and the
// name denies match any path segment, so traversal was refused
// before the leaf exceptions could apply. These fragments name
// only the store ids whose encoded package is one of the shipped
// token/password packages (the first patterns above), anchored at
// both ends: arbitrary ids and arbitrary subtrees under a shipped
// id gain no exemption.
const storeParents = [
  // The store ID also matches the name deny on each peer link.
  // Permit just the installed peer names and scope, never descendants.
  '[.]pnpm/micromark-util-subtokenize@[^/]+/node_modules/(devlop|micromark-util-(types|chunked|symbol))',
  `[.]pnpm/@radix-ui[+]react-${field}@[^/]+/node_modules/(@types|(@types/)?react(-dom)?|@radix-ui/(primitive|number|react-(context|direction|use-layout-effect|collection|roving-focus|use-controllable-state|use-effect-event|id|primitive|compose-refs|use-is-hydrated)))`,
  `[.]pnpm/(js-tokens|comma-separated-tokens|space-separated-tokens|micromark-util-subtokenize)@[^/]+(/node_modules)?`,
  `[.]pnpm/@radix-ui[+]react-${field}@[^/]+(/node_modules(/@radix-ui)?)?`
]

// These are predicates on the deny rule, not late allows. Link, content,
// external-write and host-record guards remain unconditional.
const exceptions = [
  ...dependencyPatterns.map(pattern =>
    `(require-not (regex (string-append "^" (regex-quote (param "ROOT")) "/node_modules/${pnpmPrefix}${pattern}$")))`),
  ...storeParents.map(parent =>
    `(require-not (regex (string-append "^" (regex-quote (param "ROOT")) "/node_modules/${parent}$")))`)
].join('\n    ')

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
${options.readGuards ?? ''}${options.cacheWrite ? `(allow file-read-metadata (path-ancestors (param "CACHE")))
(allow file-read* file-write* file-map-executable (subpath (param "CACHE")))
` : ''}(deny file-write* (literal (param "ROOT")))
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
    ${options.cacheWrite ? setupStages : ''}
    ${exceptions}))
${options.cacheWrite ? `(deny file-read-data file-map-executable
  (require-all (require-not (vnode-type DIRECTORY))
    (regex (string-append "^" (regex-quote (param "ROOT")) "/node_modules/[.]pnpm/[^/]+/node_modules/(@[^/]+/)?[^/]+(${packageStage}/|(/[^/]*)*${packageStage}$)"))))` : ''}
; The TypeScript adapter stays read-only and subject to the content guards.
; npm may unpack the bundled cert store but cannot read keychain data.
(deny file-write* (literal (string-append (param "ROOT") "/src/main/keychain.ts")))
(deny file-read-data file-map-executable (regex (string-append "^" (regex-quote (param "ROOT")) "/node_modules/([.]pnpm/[^/]+/node_modules/)?app-builder-lib/certs/root_certs[.]keychain$")))
(deny file-link)
${options.allowNetwork ? '(allow network-outbound (remote ip "*:*") (literal "/private/var/run/mDNSResponder"))\n(allow file-read-metadata (literal "/var"))' : '(deny network*)'}
${options.allowSymlinkCreate ? '' : '(deny file-write-create (vnode-type SYMLINK))\n'}
(deny file-read* file-write* file-map-executable
  (subpath (string-append (param "ROOT") "/.manta")))
`
}

// Public files independently verified against the npm tarballs and the
// SHA-512 integrity pins in pnpm-lock.yaml (#121). A new build or changed
// bytes require a new review. Never derive this set from a writable store.
const publicPnpmFiles = new Set([
  'CluntTh4UqKKL0+oFPUS7EB3SWxSGEkPZpJkMX60IMg2a8kvkw1qm//3uCKgyGr17ZeHF0Tf5YKdHXB+nu9jlw==', // @anthropic-ai/claude-agent-sdk@0.3.332/bridge.mjs
  'tiYK1snkx2Rn96tqD5SAFL3OqL8Y9RFB/n9PYHhRSKpm2Wn/mbEACeiPgYHD1RfT9b1vVRvI4eKJoVkV0Te5JQ==', // @anthropic-ai/claude-agent-sdk@0.3.332/core.mjs
  'GhN4UNbwbcudeFFzxBuedY7cLoUTiAIJXVO2WZrA2Z/Kh4sCssxkvW2LHbtG1P1C5TBkKE1zstLXhJLms2gJjA==', // @anthropic-ai/claude-agent-sdk@0.3.332/sdk.d.ts
  '6RKEwz5tYtWy7WA0D4ebb5YKHc3ixr03D80Y0ZZZ2UxLNUxdIsPrdKCAIdedmGGdOvoLuz/omYC6WD+hV0E6yQ==', // @anthropic-ai/sdk@1.14.0/resources/beta/beta.d.mts
  'gq5NalbPE/VFKfO56AdFRKwPKuGvGB328oOCgxEyMVbjnSoENYK+wepsdAXo6NYwjAJL4nyMPecsjMgcZpYELw==', // @anthropic-ai/sdk@1.14.0/resources/beta/beta.d.ts
  'hnNTqbTm//JQv9zhoCWc6f2fTXSSVCT72EQU7FSxkCJJEQKq6iRWd45ps/oiKidaEPCVzGwMC3doTpGigWdfsA==', // @anthropic-ai/sdk@1.14.0/src/resources/beta/beta.ts
  'BC93rPrJXgWFp+rLjPo3q0jJ6tfKfmuwvCNvlC/D3iqrfJlwB9h4T5GrcaUGYRWErpYn/4Gsy/D7mXDj+d6CRQ==', // @modelcontextprotocol/sdk@1.32.2/dist/cjs/examples/client/simpleTaskInteractiveClient.js
  'f9nu22aFPMV+esJuNzC8xInG7dtylWRA0oqRcOhJ//FdFG/uIrebKdq/4QAF12udTrPv0USDf3BGiJssynt7MQ==', // @modelcontextprotocol/sdk@1.32.2/dist/esm/examples/client/simpleTaskInteractiveClient.js
  '7gJxaqrwQV9akcuV1tx03CInFURkI4OMb6tj4S+evsGpcXq0rlhgocQDmR/aAOl4/0/q4rDs3+FVO5kvz8jMWw==', // @peculiar/webcrypto@1.7.2/build/webcrypto.es.js
  '+qok57uiavdSfMI+038n0WXvWXdYHHdpd8Lk6gLi9fI2eqZZgYiX3CbB5mFxNFvIYuHIdV8hRGjLl/+uxxTxxw==', // @peculiar/webcrypto@1.7.2/build/webcrypto.js
  'gfqxgjFXY9njYU/u+dn4Pe9GDbx0HJokVULGUB3OhuoZmiTtfW4d+wicg8meqE+rbqCyL/0dAbUe+9wEDzQriA==', // @shikijs/engine-oniguruma@3.23.0/dist/wasm-inlined.mjs
  'BUphzCAmZSTzfs/TJJ2EwmxapcUG8cpeT381xNtK1zpzu+h1UviKtzNcsTtRrv4cWSAWUBuCSBnWejOhUq4Lpg==', // @shikijs/langs@3.23.0/dist/emacs-lisp.mjs
  'K1++7Q7OAJgrlPOySMLuyOlq24f3egnCjnzF6304A2YrTUdPHpJ2pDmDB27Go2ee3xvqvwLWdirwMYZkQ4OMpg==', // @shikijs/langs@3.23.0/dist/wolfram.mjs
  'lsXZFlTQ691Y8oWTTn8cB4CpCFdoebypZhcQT5Mk0/CCfnCSyKIe3BcJ+tG492B1lQY+CcHJgM1SalIgargR5w==', // csstype@3.2.4/index.d.ts
  'Zp2xNqJuhLMSjBh4s6C+X652WA9rJbq9q+D0qtUrHSNms05KnPi7XXEyziwvs12VgLSZZcT/xbmUpzddCtCGVg==', // csstype@3.2.4/index.js.flow
  '3B8v/RjPstWsmUqC9IMsFUfTg9CcgS+Bm/hg7NsHb3rL9FpjZQk4EGgiUmVJJtmmu5loHrP/Slojmc7HSms2jw==', // dotenv@16.6.1/README-es.md
  '7qkcdasbNrMSjRKquiNkB2xrnDp1eVZxRoIWBe2PsgbJIcZ5289keIPRzGV6TYCG3xANA4veNI9m1naza2pqQg==', // dotenv@16.6.1/README.md
  'XZKL0nX7LOGpK2VL/nbpEfziYIWXRkRdDgMhDzoEntLERHFMLc2E3gC3Pt6BQVBD6PKhJrIZfDNfeA/ewC6BrA==', // jose@6.2.18/dist/webapi/key/import.js
  'zVV5yk1s/pzglMV4aNLTiJQgCbVfJK5zdWqRbyHzcziwqe35eprjiwQPRfi0chq6uJpEZMDwe4G3qR9IyBsLyA==', // lightningcss@1.33.0/node/ast.d.ts
  'Mjc1LuCjkeNmK1L0CIVI7VQgJgdkAJFJua9ODXnxFt1CXjA4tVE/xwlIZ4oYmmak0ixCBOagGaxkPw0ZTYtfpA==', // lightningcss@1.33.0/node/ast.js.flow
  'bESdCAzdWayKShfFNrlUwuqZ8zGFuY7Ysdb7VKTd3TCZfI+NE75NYPnRUfx+M+fVXBaj5eE83vSk7V2BhqpSPQ==', // mdast-util-gfm-task-list-item@2.0.1/readme.md
  'uNWNKvKCek3CcETT6PkhTmYzgDjUb6sURdrR3Gr3/6s3mpweLX/obtNRrllYvrB04EqTW2JXAixh7IfK/uz6VQ==', // micromark-extension-gfm@3.0.0/readme.md
  'Mw1NJ6NpeRY996r38B/pNGGJPfzK/YHN0vec+6+n5HTRo2o4m9SCQhJ938vYDmyfdeTq5Z49scYyYWx36RL/vg==', // micromark-extension-gfm-task-list-item@2.1.0/readme.md
  'U+suTVnfz5t4oH0il/nZjGoD+YT2AZuBN4uZ81+/LAYvPF4EiZNhG01+ujbWPUPyaXwu0IZVaFVgCz5iSzGH7A==', // tailwind-merge@3.7.1/dist/bundle-cjs.js
  '7Rj5SJ/LffICFUFmZ573X5Quy3wtUQ0Fh7VyFJVYyd8YxRAVzAN4F7xMOixecixRaPxprif+hszJ3bfcWB50CA==', // tailwind-merge@3.7.1/dist/bundle-mjs.mjs
  'Rk94gIdPW+fdljr8+CTMqWLyT4p9P/4TQWz0k3BzJjcjEdg+EPenHkblE4Tzos0E0VYeW2cauuVFYFhMIfBfhA==', // tailwind-merge@3.7.1/dist/es5/bundle-cjs.js
  'sMJAIvZedcViz116D+jmfUPGV126zTjdXYCJMu9QRzfjxoWME8HP0T7hc/EOA+4pYig+uXHWMrqgWbHF08GzTw==', // tailwind-merge@3.7.1/dist/es5/bundle-mjs.mjs
  'CsTcrtH/ICbgCvySM+qXyhwgDQhBGnxDdu9qIh1ELsTmWuS9UxTuqC0bZLaRjMOeICPtmZ/E+WMO88amp1LijQ==', // tailwind-merge@3.7.1/dist/types.d.ts
  'Ej8tu6mXaPrPk9ElE55sShQUMkik/xkKJQ7rCu2d2wLw61Zs2Os1RPp5PStQUSOmZM9D+zqNzkm+uiVgsgnJzw==', // tailwind-merge@3.7.1/src/lib/default-config.ts
  'r39Zm8gngDhSyMUI2DSq+yppOzhB7MZduCGBDe02hl1nSwgr+34XEwpF+gEfSVC+PMR1SIl8gveN+NWw/VLVEw==', // tailwind-merge@3.7.1/src/lib/types.ts
  'LZomVh3f57q2UatWRhbjekaGy+tNpKesU3ZO8k0+AyNCHJ/d+Wex1/i7Hj4ogJdmIkBhrz/gX+BcrEwPFUO71g==', // tailwindcss@4.3.5/dist/lib.js
  'AOtMj2WnjY0J8YYw4yAPhuViZUkkR3eFtECl6QY31CorpgV8BfL0dznqjq8YutznJXm+QSIpeFk78j57jYqPEQ==', // tailwindcss@4.3.5/dist/lib.mjs
  'Si+MAPN2qsvDczbipDusLeHdg06BHANaaYM2ZNJhiMFeejdM0XNlQ1PC1UF0uQxeEoQHPQl+641mIzGePJeNGg==', // undici@6.29.1/lib/llhttp/llhttp-wasm.js
  'nmOFeQwhzkvaY5jgge5/IRP4dmhualxfZqMFUbDDu99ZAaEt37cpxapupP0n4Hv+KZr8n9udhIKdZ9+wPpC4wg==', // undici@6.29.1/lib/llhttp/llhttp_simd-wasm.js
  'QI5LntCzRvqT7GVRcwXgejwEx97HY+b8e9yz5UhSEG0N14WbsAS/7yi5DPrBzI6NV4lsjGlLXv5YefAxgQoiWg==', // undici@7.30.2/lib/llhttp/llhttp-wasm.js
  'VfGG5N7P6QqLADOl5Ww8lw+5wzlNgfRiWULr86oQCPTaWUGq/i/FyhA998oJBsotAMpNDenjtmH2uyNuTqo1uQ==', // undici@7.30.2/lib/llhttp/llhttp_simd-wasm.js
  'vzuafkCygqL+ixI3+fYp/bwWTmp8vd9lNSnH1dPXf6nhHSbUVbAWo9f4fc9wFs2mVLkU7KCjcDiuU1+Jjm9ahg==', // vite@8.4.0/dist/node/chunks/build.js
])

function isPinnedPnpmFile(file: string, bytes: Buffer, filesDir?: string): boolean {
  if (!filesDir || !file.startsWith(filesDir + '/')) return false
  const digest = createHash('sha512').update(bytes).digest()
  const hex = digest.toString('hex')
  return file === join(filesDir, hex.slice(0, 2), hex.slice(2)) &&
    publicPnpmFiles.has(digest.toString('base64'))
}

// Protect recognizable keys even under an ordinary filename. Inspect small
// regular files only, without following links. Never put contents in argv.
function hasKey(file: string, root: string, code: boolean, filesDir?: string): boolean {
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stat = fstatSync(fd)
    if (!stat.isFile() || stat.nlink !== 1 || realpathSync.native(file) !== file) throw new Error()
    const bytes = readFileSync(fd)
    if (bytes.includes(0)) return code
    // A base64 SHA-512 digest in a lockfile can contain an incidental
    // case-insensitive "ASIA" match. Keep scanning every other field.
    const raw = bytes.toString()
    // Never suppress a canonical AWS identifier, even in a digest.
    if (/(?:AKIA|ASIA)[A-Z0-9]{16}/.test(raw)) return true
    // pnpm-lock.yaml carries the same digests inline
    // (`integrity: sha512-...`), so strip them there too; only the
    // root lockfiles get this treatment, exactly as before.
    const text = file === join(root, 'package-lock.json')
      ? raw.replace(/^ *"integrity": "sha512-[A-Za-z0-9+/]{86}==",?$/gm, '')
      : file === join(root, 'pnpm-lock.yaml')
        ? raw.replace(/sha512-[A-Za-z0-9+/]{86}==/g, '')
        : raw
    const detected = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----|(?:AKIA|ASIA)[A-Z0-9]{16}|(?:gh[pousr]_|github_pat_|sk-|xox[baprs]-)[\w-]{16,}/i.test(text)
    return detected && !isPinnedPnpmFile(file, bytes, filesDir)
  } finally {
    closeSync(fd)
  }
}

function checkTree(path: string, device: number, protectedFiles: Set<string>, root: string, filesDir?: string, scan = true): void {
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    const file = join(path, entry.name)
    if (protectedFiles.has(file)) continue
    const stat = lstatSync(file)
    if (stat.dev !== device || (!stat.isSymbolicLink() && !stat.isDirectory() &&
        (!stat.isFile() || stat.nlink !== 1))) throw new Error('Unsafe workspace')
    // The profile covers canonical spellings, including paths created later.
    const relative = root ? file.slice(root.length + 1) : ''
    // A leftover staging directory is not an installer-created path
    // for this run. Never apply temporary access to existing entries.
    if (relative.startsWith('node_modules/.pnpm/') && entry.name.includes('_pacquet-stage_')) {
      protectedFiles.add(file)
      continue
    }
    // A shipped package's store-id directory (and only that) also
    // counts as shipped for traversal: its decoded package name
    // matches a shipped pattern below it, so the name-based
    // protected handling further down must not stop the walk (or
    // deny the whole subtree in Setup guards) before the shipped
    // files are reached.
    const shipped = dependencyPath.test(relative) || storeLeadsToShipped(relative)
    const code = shipped || relative === 'src/main/keychain.ts'
    if (!shipped && /^(?:\.(?:env|git|ssh|aws|gnupg|config|docker|npmrc|netrc|pypirc|opencode|manta-opencode|claude|codex|kube|azure)|id_(?:rsa|ecdsa|ed25519|dsa)|auth\.json$)|secret|credential|password|token|api[-_]?key|\.(?:pem|key|pfx|p12)$/i.test(entry.name)) {
      // Preserve protected mixed-case aliases even on case-sensitive volumes.
      if (entry.name !== entry.name.toLowerCase() || /api[-_]?key/i.test(entry.name)) protectedFiles.add(file)
      continue
    }
    if (stat.isDirectory()) {
      checkTree(file, device, protectedFiles, root, filesDir, scan && entry.name !== 'node_modules')
    } else if ((scan || shipped) && stat.isFile() &&
               !/^node_modules\/(\.pnpm\/[^/]+\/node_modules\/)?app-builder-lib\/certs\/root_certs\.keychain$/.test(relative)) {
      if (stat.size > 1024 * 1024 ? code : hasKey(file, root, code && !relative.endsWith('.png'), filesDir)) {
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
  for (const path of roots) {
    const filesDir = path !== roots[0] && path === roots[1] && basename(path) === 'setup-cache'
      ? join(path, 'pnpm-files/v11/files') : undefined
    checkTree(path, lstatSync(path).dev, protectedFiles, path === roots[0] ? path : '', filesDir)
  }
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
