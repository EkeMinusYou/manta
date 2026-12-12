import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { Worker } from 'node:worker_threads'

const lib = 'src/renderer/src/lib/'
const shared = 'src/shared/'
const followUp = 'tools/qa/worker-follow-up.test.cjs'

// Reviewed Manta tests from de777ec and #44 (identical extracted cases). Pin the complete test file, including
// setup, before taking a portable case out of a mixed Node/renderer suite.
const trusted = new Map([
  ['tools/qa/activity.test.cjs', new Set(['7742830e3ab0737c8419c3477e61c47e269461648cf5c675c90745d9ca7bba72'])],
  ['tools/qa/composer-keydown.test.cjs', new Set(['c2b23daf05d279a36b0e317b149be69644b0997ac7d02ff1ebc16169d1137f28'])],
  [followUp, new Set(['b22d84176400a4f615c10f7bfa5cfb7cfba77a1e975fa89b016dfb52ef3247c1', '05e2663eac1d07a47426024fe0bdb689cc7ed352f0ab73fd478bdd82527a065f'])],
  ['tools/qa/worker-progress.test.mjs', new Set(['35aa86bc6ca233b6f321ff9318d499b1e4d2a0248ddbc4e1849dd827008c42b8', 'a1e9331f29b91555b26bb6cf81b9d1d6d8fdf5a3891fc3c2a4e8be2f153627cb'])]
])

const suites = [
  {
    paths: [lib + 'command-preview.ts', lib + 'home-delivery.ts'],
    tests: ['tools/qa/activity.test.cjs'], counts: [11, 3, 9]
  },
  {
    paths: [lib + 'composer-keydown.ts', lib + 'text-input/ime/ime-composition-keyboard-event.ts'],
    tests: ['tools/qa/composer-keydown.test.cjs'], counts: [26, 8]
  },
  {
    paths: [shared + 'worker-dock.ts', shared + 'dispatch-chat.ts'],
    tests: [followUp], counts: [2]
  },
  {
    paths: [lib + 'worker-progress.ts'],
    tests: [followUp, 'tools/qa/worker-progress.test.mjs'], counts: [5, 15, 5]
  }
]

export interface LocalSuite {
  sources: [string, string][]
  tests: string
}

function lines(source: string, first: number, last: number): string {
  return source.split('\n').slice(first - 1, last).join('\n')
}

function driver(tests: string[], source: Map<string, string>): string {
  const first = source.get(tests[0])!
  if (tests[0] !== followUp) return first
  const setup = "const {test}=require('node:test'),assert=require('node:assert/strict'),load=require('jiti').createJiti();\n"
  if (tests.length === 1) return setup + lines(first, 383, 390)
  return setup + lines(first, 13, 44) +
    "\nconst {mergeDispatches,reconcileProgress}=load('../../src/renderer/src/lib/worker-progress.ts');\n" +
    lines(source.get(tests[1])!, 27, 38)
}

async function run(suite: LocalSuite, counts: number[]): Promise<void> {
  const thread = new Worker(join(__dirname, 'integration-runner.js'), {
    workerData: suite, env: {}, execArgv: [], stdout: true, stderr: true,
    resourceLimits: { maxOldGenerationSizeMb: 64, stackSizeMb: 4 }
  })
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(fail, 5000)
    let received = false
    function fail() {
      clearTimeout(timer)
      void thread.terminate()
      reject(new Error('Isolated TypeScript regression failed or timed out.'))
    }
    thread.on('error', fail)
    thread.on('message', (report: unknown) => {
      // No exit-code-only or self-reported pass. Compare every actual/expected
      // pair from the independent driver and require all reviewed cases.
      if (received || !Array.isArray(report) || report.length !== counts.length ||
          !counts.every((n, i) => Array.isArray(report[i]) && report[i].length === n &&
            report[i].every((pair: unknown) => Array.isArray(pair) && pair.length === 2 &&
              isDeepStrictEqual(pair[0], pair[1])))) return fail()
      received = true
    })
    thread.once('exit', code => {
      clearTimeout(timer)
      if (code !== 0 || !received) return fail()
      resolve()
    })
  })
}

export async function testLocalTypescript(
  changed: Map<string, Buffer>,
  read: (revision: 'base' | 'sha', path: string) => Promise<Buffer>
): Promise<boolean> {
  const selected = suites.filter(group => group.paths.some(path => changed.has(path)))
  if (!selected.length || [...changed.keys()].some(file => !selected.some(s => s.paths.includes(file)))) return false
  const tests = new Map<string, string>()
  for (const path of new Set(selected.flatMap(s => s.tests))) {
    const data = await read('base', path)
    if (!trusted.get(path)?.has(createHash('sha256').update(data).digest('hex'))) {
      throw new Error('Unrecognized baseline test suite.')
    }
    tests.set(path, data.toString('utf8'))
  }
  for (const group of selected) {
    const sources: LocalSuite['sources'] = []
    for (const path of group.paths) {
      const data = changed.get(path) ?? await read('sha', path)
      if (!data.length || data.length > 256 * 1024) throw new Error('Invalid TypeScript input size.')
      sources.push([path, new TextDecoder('utf-8', { fatal: true }).decode(data)])
    }
    await run({ sources, tests: driver(group.tests, tests) }, group.counts)
  }
  return true
}
