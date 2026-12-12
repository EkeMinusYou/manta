// Exercise run-all's exit contract without launching any UI.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

test('surface QA distinguishes findings from failed layers and stale output', t => {
  const root = mkdtempSync(join(tmpdir(), 'manta-surface-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const dir = join(root, 'tools/qa')
  mkdirSync(dir, { recursive: true })
  mkdirSync(join(root, 'docs/qa'), { recursive: true })
  copyFileSync(new URL('./run-all.mjs', import.meta.url), join(dir, 'run-all.mjs'))
  const stub = (script, code) => writeFileSync(join(dir, script), "import { writeFileSync } from 'node:fs'\n" + code)
  const run = () => spawnSync(process.execPath, ['run-all.mjs'], { cwd: dir, encoding: 'utf8' })
  stub('surface-rules.mjs', `
    if (process.argv.includes('--self-test')) process.exit(0)
    writeFileSync(process.argv[3], '{"unexplained":[],"explained":[]}')
  `)
  stub('compare-orca.mjs', "writeFileSync(process.argv[3] ?? 'compare-results.json', '{}')")
  stub('journeys.mjs', `
    writeFileSync(process.argv[3] ?? 'journeys-results.json', '{"holes":[{"kind":"no-label","detail":"missing"}]}')
    process.exit(1)
  `)
  const result = run()
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /small-fix 1/)
  stub('journeys.mjs', 'process.exit(1)')
  assert.equal(run().status, 1, 'must reject a stale journey report')
  stub('journeys.mjs', "writeFileSync(process.argv[3], '{}'); process.exit(2)")
  assert.equal(run().status, 1, 'must propagate a harness error')
  stub('surface-rules.mjs', `
    if (process.argv.includes('--self-test')) process.exit(1)
    writeFileSync(process.argv[3], '{"unexplained":[],"explained":[]}')
  `)
  stub('journeys.mjs', "writeFileSync(process.argv[3], '{}')")
  assert.equal(run().status, 1, 'must propagate a failed self-test')
})
