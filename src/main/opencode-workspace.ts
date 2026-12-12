import { execFileSync } from 'node:child_process'
import { closeSync, constants, fstatSync, openSync, readFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, parse, relative, isAbsolute } from 'node:path'
import { goEnv } from './opencode-go'

// The model process never grants a built-in tool. Its sole MCP server and
// every descendant start inside Seatbelt, without the provider environment.
const profile = String.raw`(version 1)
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
(deny file-write* (literal (param "ROOT")))
(deny file-read* file-write* file-map-executable
  (regex #"/\.(env|git|ssh|aws|gnupg|config|docker|npmrc|netrc|pypirc|opencode|manta-opencode|claude|codex|kube|azure)")
  (regex #"/[^/]*(secret|credential|password|token|private[-_]?key|\.env|\.pem|\.p12|\.pfx|\.key|\.jks|\.kdbx)")
  (regex #"/(id_(rsa|ecdsa|ed25519|dsa)|auth\.json|bot\.json|session\.json|conversation\.jsonl)"))
(deny file-link network*)
(deny file-write-create (vnode-type SYMLINK))
(deny file-read* file-write* file-map-executable
  (regex #"/(api[-_]?key|service[-_]?account|keychain|kubeconfig|passwd|oauth|\.local/|\.manta/[^/]+/accounts/)")
  (regex #"/[^/]*\.(keystore|keytab|der|crt|cer|mobileprovision|sqlite3?|db|tfstate|tfvars)(/|$)"))
(deny file-read* file-write* file-map-executable
  (subpath (string-append (param "ROOT") "/.manta")))
`

// Only the schema below crosses the MCP boundary. Command text is passed
// to sh verbatim *inside* the sandbox. Search patterns are never paths.
const server = String.raw`
const fs = require('node:fs'), path = require('node:path'), cp = require('node:child_process')
const root = process.argv[1], base = process.argv[2]
process.chdir(root)
const fields = {
  read:['path'], list:['path'], glob:['pattern','path'], grep:['pattern','path'],
  write:['path','content'], edit:['path','oldString','newString'], shell:['command'], diff:[]
}
const tools = Object.entries(fields).map(([name,keys])=>({
  name, description: name==='shell' ? 'Run offline tests, lint, builds or commands in the workspace. Use workspace_diff for Git diff.' :
    name==='diff' ? 'Show changes to tracked source files against the Git index snapshot.' : name+' in the workspace',
  inputSchema:{type:'object',additionalProperties:false,properties:Object.fromEntries(keys.map(k=>[k,{type:'string'}])),
    required:keys.filter(k=>k!=='path'||['read','edit','write'].includes(name))}
}))
function run(cmd,args,ok=[0]) {
  const r=cp.spawnSync(cmd,args,{timeout:120000,maxBuffer:1024*1024,encoding:'utf8',stdio:['ignore','pipe','pipe']})
  const text=(r.stdout||'')+(r.stderr||'')
  if(!ok.includes(r.status)) throw Error('Exit '+r.status+' '+text)
  return text
}
function call(name,a) {
  const tool=tools.find(t=>t.name===name)
  if(!tool || !a || Object.keys(a).some(k=>!fields[name].includes(k)||typeof a[k]!=='string') ||
    tool.inputSchema.required.some(k=>typeof a[k]!=='string')) throw Error('Invalid workspace request')
  const file=path.resolve(root,a.path||'.')
  if(file!==root && !file.startsWith(root+'/')) throw Error('Outside workspace')
  let parent=root
  for(const part of path.relative(root,file).split('/')) {
    parent=path.join(parent,part)
    if(fs.lstatSync(parent,{throwIfNoEntry:false})?.isSymbolicLink()) throw Error('Link refused')
  }
  switch(name) {
    case 'shell': return run('/bin/sh',['-c',a.command])
    case 'grep': return run('/opt/homebrew/bin/rg',['--no-messages','-n','-e',a.pattern,'--',file],[0,1,2])
    case 'glob': return run('/opt/homebrew/bin/rg',['--no-messages','--files','-g',a.pattern,'--',file],[0,1,2])
    case 'list': return fs.readdirSync(file).join('\n')
    case 'read': return fs.statSync(file).isDirectory()?fs.readdirSync(file).join('\n'):fs.readFileSync(file,'utf8')
    case 'write': fs.writeFileSync(file,a.content); return 'Written'
    case 'edit': {
      const text=fs.readFileSync(file,'utf8')
      if(!a.oldString || text.split(a.oldString).length!==2) throw Error('Expected one match')
      fs.writeFileSync(file,text.replace(a.oldString,()=>a.newString)); return 'Edited'
    }
    case 'diff': {
      if(!fs.readdirSync(base).length) throw Error('No verified Git index snapshot')
      let result=''
      for(const rel of fs.readdirSync(base,{recursive:true})) {
        const from=path.join(base,rel), to=path.join(root,rel)
        if(!fs.statSync(from).isFile()) continue
        const current=fs.lstatSync(to,{throwIfNoEntry:false})
        if(!current || (current.isFile() && !fs.readFileSync(from).equals(fs.readFileSync(to))))
          result+=run('/usr/bin/diff',['-u',from,current?to:'/dev/null'],[0,1])
      }
      return result
    }
  }
}
require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
  const {id,method,params}=JSON.parse(line)
  if(id==null) return
  let result
  try {
    if(method==='initialize') result={protocolVersion:params.protocolVersion,capabilities:{tools:{}},serverInfo:{name:'workspace',version:'1'}}
    else if(method==='tools/list') result={tools}
    else if(method==='ping') result={}
    else if(method==='tools/call') result={content:[{type:'text',text:call(params.name,params.arguments||{}).slice(0,64000)||'OK'}]}
    else throw Error('Unsupported workspace method')
  } catch(e) { result={isError:true,content:[{type:'text',text:String(e).slice(0,64000)}]} }
  console.log(JSON.stringify({id,jsonrpc:'2.0',result}))
})
`

// Seatbelt resolves symlinks at access time. A pre-existing hard link,
// however, is another name *inside* the permitted root for the same inode.
const botRecords = ['worktrees', 'workers', 'dispatches', 'gates', 'threads', 'account', 'attachments',
  'import', 'manta', 'permissions.json', 'queue.jsonl', 'schedules.json', 'schedule-runs.jsonl',
  'items.jsonl', 'items-seen.json', 'chats.json', 'soul-history.json']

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
    if (stat.isDirectory()) {
      checkTree(file, device, protectedFiles, scan && entry.name !== 'node_modules')
    } else if (scan && stat.isFile() && stat.size <= 1024 * 1024 && hasKey(file)) {
      protectedFiles.add(file)
    }
  }
}

// A legacy worker has no launch directory yet. Probe the real tool stack
// once in an empty directory. Each launch still checks its own root.
let migrationSupport: boolean | undefined
export function canMigrateGoTools(): boolean {
  if (migrationSupport !== undefined) return migrationSupport
  migrationSupport = false
  let root: string | undefined
  try {
    root = mkdtempSync(join(realpathSync.native(tmpdir()), 'manta-go-probe-'))
    const probe = goWorkspace(root, null)
    migrationSupport = probe.available
    probe.close()
  } catch {
    // No positive evidence of confinement means Ask.
  } finally {
    if (root) {
      try { rmSync(root, { recursive: true, force: true }) } catch { /* empty probe */ }
    }
  }
  return migrationSupport
}

export function goWorkspace(root: string, account: string | null, instructions?: string,
  baseline?: Map<string, Buffer> | null) {
  try {
    return prepareWorkspace(root, account, instructions, baseline)
  } catch {
    // Even if temporary storage failed, never inherit project credentials.
    return { cwd: root, env: goEnv(account, { PATH: '/opt/homebrew/bin:/usr/bin:/bin' }),
      available: false, close: () => {} }
  }
}

function prepareWorkspace(root: string, account: string | null, instructions?: string,
  baseline?: Map<string, Buffer> | null) {
  const dir = mkdtempSync(join(realpathSync.native(tmpdir()), 'manta-go-'))
  const close = () => {
    try { rmSync(dir, { force: true, recursive: true }) } catch { /* A busy scratch directory must not crash main. */ }
  }
  try {
    const temp = join(dir, 'scratch')
    const base = join(dir, 'index')
    const cwd = join(dir, 'model')
    const config = join(dir, 'config')
    for (const folder of [temp, base, cwd, config]) mkdirSync(folder)
    if (instructions) writeFileSync(join(config, 'AGENTS.md'), instructions)
    const env = goEnv(account, { PATH: '/opt/homebrew/bin:/usr/bin:/bin' }, config)
    env.XDG_CONFIG_HOME = config
    env.XDG_CACHE_HOME = join(dir, 'cache')
    env.XDG_STATE_HOME = join(dir, 'state')
    env.GIT_CEILING_DIRECTORIES = dir
    env.OPENCODE_DISABLE_MODELS_FETCH = '1'
    env.OPENCODE_DISABLE_EXTERNAL_SKILLS = '1'
    const settings = JSON.parse(env.OPENCODE_CONFIG_CONTENT!)
    settings.permissions = [{ action: '*', resource: '*', effect: 'deny' }]
    let available = false
    try {
      const contains = (path: string) => {
        const rel = relative(root, path)
        return !isAbsolute(rel) && rel !== '..' && !rel.startsWith('../')
      }
      if (baseline === null || process.platform !== 'darwin' || root === parse(root).root || contains(homedir()) ||
          contains(process.env.MANTA_HOME ?? join(homedir(), '.manta')) || contains(env.XDG_DATA_HOME ?? join(homedir(), '.local/share')) ||
          (account && contains(account)) || (env.OPENCODE_DB && contains(env.OPENCODE_DB)) ||
          root !== realpathSync.native(root) || dir.startsWith(root + '/') ||
          !existsSync('/opt/homebrew/bin/rg') || /[{}\n\r]/.test(root)) throw new Error()
      const protectedFiles = new Set(instructions === undefined ? [] : botRecords.map(name => join(root, name)))
      checkTree(root, lstatSync(root).dev, protectedFiles)
      const parameters: string[] = []
      const guards: string[] = []
      const parents = new Set<string>()
      for (const file of protectedFiles) {
        if (/[{}\n\r]/.test(file) || parameters.length >= 256) throw new Error()
        const key = 'BLOCK' + parameters.length
        parameters.push('-D', key + '=' + file)
        guards.push('(deny file-read* file-write* file-map-executable (subpath (param "' + key + '")))')
        for (let parent = dirname(file); parent !== root; parent = dirname(parent)) parents.add(parent)
      }
      for (const parent of parents) {
        if (parameters.length >= 512) throw new Error()
        const key = 'PARENT' + parameters.length
        parameters.push('-D', key + '=' + parent)
        guards.push('(deny file-write-unlink (literal (param "' + key + '")))')
      }
      for (const [name, bytes] of baseline ?? []) {
        const file = join(base, name)
        if (!file.startsWith(base + '/')) throw new Error()
        mkdirSync(parse(file).dir, { recursive: true })
        writeFileSync(file, bytes, { flag: 'wx' })
      }
      const command = ['/usr/bin/env', '-i', 'PATH=/opt/homebrew/bin:/usr/bin:/bin',
        'HOME=' + temp, 'TMPDIR=' + temp, 'OPENSSL_CONF=/dev/null', 'npm_config_offline=true',
        '/usr/bin/sandbox-exec', '-D', 'ROOT=' + root, '-D', 'TEMP=' + temp,
        '-D', 'BASE=' + base, ...parameters, '-p', profile + guards.join('\n'), '/opt/homebrew/bin/node', '-e']
      execFileSync(command[0], [...command.slice(1), 'process.chdir(process.argv[1])', root],
        { cwd, env: {}, timeout: 5000, stdio: 'ignore' })
      settings.mcp = { workspace: { type: 'local', command: [...command, server, root, base] } }
      for (const name of ['read','list','grep','glob','write','edit','shell','diff']) {
        settings.permissions.push({ action: 'workspace_' + name, resource: '*', effect: 'allow' })
      }
      available = true
    } catch {
      // Drop every MCP exception and require an owner decision for each call.
      delete settings.mcp
      settings.permissions = [{ action: '*', resource: '*', effect: 'ask' }]
    }
    env.OPENCODE_CONFIG_CONTENT = JSON.stringify(settings)
    return { cwd, env, close, available }
  } catch (error) {
    close()
    throw error
  }
}
