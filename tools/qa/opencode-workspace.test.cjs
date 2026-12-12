// Run on macOS outside any parent sandbox with TMPDIR set to the QA directory.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { spawnSync, execFileSync } = require('node:child_process')
const load = require('jiti').createJiti(__filename,{fsCache:false})
const {goWorkspace} = load('../../src/main/opencode-workspace.ts')

function fixture(t) {
  const dir = fs.mkdtempSync(join(fs.realpathSync(tmpdir()),'go-tool-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const root = join(dir,'folder')
  fs.mkdirSync(root)
  return {dir,root}
}

test('unsafe workspace requires approval with no automatic grants', t=>{
  const {dir,root} = fixture(t)
  fs.writeFileSync(join(dir,'private'),'dummy')
  fs.linkSync(join(dir,'private'),join(root,'alias'))
  const w = goWorkspace(root,join(dir,'account'))
  t.after(w.close)
  assert.equal(w.available,false)
  const config = JSON.parse(w.env.OPENCODE_CONFIG_CONTENT)
  assert.equal(config.mcp,undefined)
  assert.deepEqual(config.permissions,[{action:'*',resource:'*',effect:'ask'}])
})

test('Seatbelt protects host state and the read-only Git comparison', {skip:process.env.MANTA_TEST_SEATBELT!=='1'}, t=>{
  const {dir,root} = fixture(t)
  const name = 'src/main/permission-modes.ts'
  const original = execFileSync('/usr/bin/git',['show',':'+name],{env:{PATH:'/usr/bin:/bin',HOME:dir,GIT_OPTIONAL_LOCKS:'0'}})
  fs.mkdirSync(join(root,'src/main'),{recursive:true})
  fs.writeFileSync(join(root,name),Buffer.concat([original,Buffer.from('// edited\n')]))
  fs.writeFileSync(join(root,'bot.json'),'dummy')
  fs.mkdirSync(join(root,'gates'))
  const w = goWorkspace(root,join(dir,'account'),'workspace',new Map([[name,original]]))
  t.after(w.close)
  assert.equal(w.available,true)
  const [exe,...args]=JSON.parse(w.env.OPENCODE_CONFIG_CONTENT).mcp.workspace.command
  const commands = [['diff',{}],['unknown',{}],['shell',{command:'echo bad > gates/gate.json'}],['shell',{command:'cat bot.json'}],
    ['shell',{command:'echo bad > "'+args.at(-1)+'/'+name+'"'}],
    ['shell',{command:'node -e "require(\'fs\').readFileSync(\'../outside\')"'}]]
  fs.writeFileSync(join(dir,'outside'),'dummy')
  const input = commands.map(([name,a],id)=>JSON.stringify({id,method:'tools/call',params:{name,arguments:a}})).join('\n')
  const result=spawnSync(exe,args,{cwd:w.cwd,env:{},input,encoding:'utf8',timeout:10000})
  assert.equal(result.status,0,result.stderr)
  const output=result.stdout.trim().split('\n').map(line=>JSON.parse(line).result)
  assert.equal(output.length,commands.length)
  assert.match(output[0].content[0].text,/\+\/\/ edited/)
  for(const row of output.slice(1)) assert.equal(row.isError,true)
  assert.match(output.at(-1).content[0].text,/EPERM/)
  assert.deepEqual(fs.readFileSync(join(args.at(-1),name)),original)
})
