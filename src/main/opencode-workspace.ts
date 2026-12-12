import { execFileSync } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, parse, relative, isAbsolute } from 'node:path'
import { goEnv } from './opencode-go'
import { dependencyPath, externalReadGuards, externalWriteDenies, seatbeltProfile, workspacePathGuards } from './seatbelt-profile'

// The model process never grants a built-in tool. Its sole MCP server and
// every descendant start inside Seatbelt, without the provider environment.
// Owner-configured external read-only directories (projects.ts) reach the
// tools only as extra read roots: the Seatbelt profile denies writes
// there, and the MCP server below refuses write/edit calls and any
// secret-looking segment under them.

// Only the schema below crosses the MCP boundary. Command text is passed
// to sh verbatim *inside* the sandbox. Search patterns are never paths.
const server = String.raw`
const fs = require('node:fs'), path = require('node:path'), cp = require('node:child_process')
const root = process.argv[1], base = process.argv[2], exts = process.argv.slice(3)
process.chdir(root)
const dependencyPath = new RegExp(${JSON.stringify(dependencyPath.source)})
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
  let home=root, external=false
  if(file!==root && !file.startsWith(root+'/')) {
    home=exts.find(ext=>file===ext||file.startsWith(ext+'/'))
    if(!home) throw Error('Outside workspace')
    external=true
    if(!['read','list','glob','grep'].includes(name)) throw Error('Read-only external directory')
  }
  let parent=home
  for(const part of path.relative(home,file).split('/').filter(Boolean)) {
    parent=path.join(parent,part)
    if(fs.lstatSync(parent,{throwIfNoEntry:false})?.isSymbolicLink()) throw Error('Link refused')
    if(!external && dependencyPath.test(path.relative(root,parent))) continue
    if(/^\.(env|git|ssh|aws|gnupg|config|docker|npmrc|netrc|pypirc|opencode|claude|codex|kube|azure)/.test(part) ||
      /(secret|credential|password|passwd|api[-_]?key|private[-_]?key|service[-_]?account|kubeconfig|keychain|\.pem$|\.p12$|\.pfx$|\.key$|\.jks$|\.kdbx$|\.env($|\.))/i.test(part) ||
      /^(id_(rsa|ecdsa|ed25519|dsa)|auth\.json)$/.test(part)) throw Error('Protected path')
  }
  if(external) { const st=fs.lstatSync(file,{throwIfNoEntry:false}); if(st?.isFile()&&st.nlink!==1) throw Error('Link refused') }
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
  baseline?: Map<string, Buffer> | null, externalReadDirs: readonly string[] = []) {
  try {
    return prepareWorkspace(root, account, instructions, baseline, externalReadDirs)
  } catch {
    // Even if temporary storage failed, never inherit project credentials.
    return { cwd: root, env: goEnv(account, { PATH: '/opt/homebrew/bin:/usr/bin:/bin' }),
      available: false, reason: 'temporary environment', close: () => {} }
  }
}

function prepareWorkspace(root: string, account: string | null, instructions?: string,
  baseline?: Map<string, Buffer> | null, externalReadDirs: readonly string[] = []) {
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
    let reason = 'Git ownership or index verification'
    try {
      const contains = (path: string) => {
        const rel = relative(root, path)
        return !isAbsolute(rel) && rel !== '..' && !rel.startsWith('../')
      }
      if (baseline === null) throw new Error()
      reason = 'missing Homebrew node or rg'
      if (!existsSync('/opt/homebrew/bin/node') || !existsSync('/opt/homebrew/bin/rg')) {
        throw new Error()
      }
      reason = 'workspace path or host storage'
      if (process.platform !== 'darwin' || root === parse(root).root || contains(homedir()) ||
          contains(process.env.MANTA_HOME ?? join(homedir(), '.manta')) || contains(env.XDG_DATA_HOME ?? join(homedir(), '.local/share')) ||
          (account && contains(account)) || (env.OPENCODE_DB && contains(env.OPENCODE_DB)) ||
          root !== realpathSync.native(root) || dir.startsWith(root + '/') ||
          /[{}\n\r]/.test(root)) throw new Error()
      // Owner-configured external read-only directories: canonicalized,
      // confined away from the host's own stores, and scanned like the
      // root (hard links and recognizable keys fail the whole launch
      // closed before the CLI is started).
      reason = 'external read-only directory'
      const rootReal = realpathSync.native(root)
      let homeReal = homedir()
      try { homeReal = realpathSync.native(homedir()) } catch { /* keep the lexical home */ }
      const manhomeGiven = process.env.MANTA_HOME ?? join(homedir(), '.manta')
      let manhomeReal = manhomeGiven
      try { manhomeReal = realpathSync.native(manhomeGiven) } catch { /* keep the lexical path */ }
      const extRoots: string[] = []
      for (const ext of externalReadDirs) {
        if (/[{}\n\r]/.test(ext)) throw new Error()
        const real = realpathSync.native(ext)
        if (!lstatSync(real).isDirectory()) throw new Error()
        if (real !== ext || real === rootReal || real.startsWith(rootReal + '/') ||
            homeReal.startsWith(real + '/') || dir.startsWith(real + '/') ||
            [account, env.XDG_DATA_HOME, env.OPENCODE_DB].some(store => store &&
              (real === store || real.startsWith(store + '/') || store.startsWith(real + '/')))) throw new Error()
        if (real === parse(real).root || real === homeReal || rootReal.startsWith(real + '/') ||
          real === manhomeReal || real.startsWith(manhomeReal + '/') || manhomeReal.startsWith(real + '/')) {
          throw new Error()
        }
        if (!extRoots.includes(real)) extRoots.push(real)
      }
      reason = 'unsafe link, device or unreadable workspace file'
      const protectedFiles = new Set(instructions === undefined ? [] : botRecords.map(name => join(root, name)))
      const { parameters, guards } = workspacePathGuards([root, ...extRoots], protectedFiles)
      reason = 'Git index snapshot'
      for (const [name, bytes] of baseline ?? []) {
        const file = join(base, name)
        if (!file.startsWith(base + '/')) throw new Error()
        mkdirSync(parse(file).dir, { recursive: true })
        writeFileSync(file, bytes, { flag: 'wx' })
      }
      const extParameters: string[] = []
      extRoots.forEach((ext, index) => extParameters.push('-D', 'EXT' + index + '=' + ext))
      const command = ['/usr/bin/env', '-i', 'PATH=/opt/homebrew/bin:/usr/bin:/bin',
        'HOME=' + temp, 'TMPDIR=' + temp, 'OPENSSL_CONF=/dev/null', 'npm_config_offline=true',
        '/usr/bin/sandbox-exec', '-D', 'ROOT=' + root, '-D', 'TEMP=' + temp,
        '-D', 'BASE=' + base, ...extParameters, ...parameters, '-p',
        seatbeltProfile({ readGuards: externalReadGuards(extRoots.length) }) +
          [...externalWriteDenies(extRoots.length), ...guards].join('\n'), '/opt/homebrew/bin/node', '-e']
      reason = 'macOS Seatbelt startup'
      execFileSync(command[0], [...command.slice(1), 'process.chdir(process.argv[1])', root],
        { cwd, env: {}, timeout: 5000, stdio: 'ignore' })
      settings.mcp = { workspace: { type: 'local', command: [...command, server, root, base, ...extRoots] } }
      for (const name of ['read','list','grep','glob','write','edit','shell','diff']) {
        settings.permissions.push({ action: 'workspace_' + name, resource: '*', effect: 'allow' })
      }
      available = true
    } catch {
      // Drop all grants. Both callers stop before spawning an unconfined CLI.
      delete settings.mcp
      settings.permissions = [{ action: '*', resource: '*', effect: 'ask' }]
    }
    env.OPENCODE_CONFIG_CONTENT = JSON.stringify(settings)
    return { cwd, env, close, available, reason }
  } catch (error) {
    close()
    throw error
  }
}
