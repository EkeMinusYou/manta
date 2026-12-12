// Exercise the production ticket + inspection. Replace Git and ownership lookup
// in memory. No Git repository, provider, receipt or real index is required.
import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync, existsSync } from 'node:fs'
import { rolldown } from 'rolldown'
import { createRequire } from 'node:module'

test('inspection failures retain the complete report and never write a Git object or receipt',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'inspect-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const build=await rolldown({
    input:'src/main/worker-git.ts',platform:'node',
    plugins:[{name:'mock-git',load(id) {
      if (!id.endsWith('/worker-git.ts')) return
      const original=readFileSync(id,'utf8')
      const code=original.replace(/const execute = promisify\(execFile\)/,
        'const execute = () => { throw Error("Git disabled") }')
        .replace(/async function verifyWorkerScope\([^\n]+\n[\s\S]*?\n}/,
          'async function verifyWorkerScope(s) { return {dir:s.home,head:"base"} }')
        .replace('  const pending = execute(',`
          const op=args[2]
          globalThis.calls.push(op)
          if (op==='status') return Buffer.from(globalThis.status)
          if (op==='ls-files'||op==='diff-index') return Buffer.alloc(0)
          throw Error('unexpected command')
          const pending = execute(`)
      assert.ok(code.includes('Git disabled') && code.includes('globalThis.calls') && code.includes('dir:s.home'))
      return code
    }}]
  })
  const {output}=await build.generate({format:'cjs'})
  await build.close()
  const api={exports:{}}
  const state={calls:[],status:''}
  new Function('require','module','exports','globalThis',output[0].code)(
    createRequire(import.meta.url),api,api.exports,state)
  const source='completed report\nline two\n'
  const bad=['bad.ts','binary.png','oversize.txt','link.ts','notes.env']
  const scope={home:dir,workdir:dir,secrets:['private-fixture-data']}
  writeFileSync(join(dir,'ok.ts'),'export const a = 7')
  writeFileSync(join(dir,bad[0]),scope.secrets[0])
  writeFileSync(join(dir,bad[1]),Buffer.from([0,4]))
  writeFileSync(join(dir,bad[2]),Buffer.alloc(4194305))
  symlinkSync('ok.ts',join(dir,bad[3]))
  writeFileSync(join(dir,bad[4]),'test')
  for(const file of bad) for(const explicit of [false,true]){
    state.status=''
    const receipts=[]
    const ticket=await api.exports.offerLocalCommit(scope,r=>receipts.push(r))
    const marker=ticket.instruction.match(/MANTA_COMMIT_[0-9a-f-]+ /)[0]
    state.status='?? ok.ts\0?? '+file+'\0'
    const result=await ticket.finish(source+marker+JSON.stringify({
      message:'fixture',...(explicit?{files:['ok.ts',file]}:{})
    }),()=>true)
    assert.ok(result.startsWith(source+'Manta local commit blocked:'),result)
    assert.ok(result.includes(file))
    assert.ok(!result.includes(scope.secrets[0]))
    assert.deepEqual(receipts,[])
    assert.equal(existsSync(join(dir,'index.lock')),false)
    assert.ok(state.calls.every(op=>['status','ls-files','diff-index'].includes(op)))
    const invalid=await ticket.finish(source+marker+'{',()=>true)
    assert.ok(invalid.startsWith(source+'Manta could not confirm'))
  }
})
