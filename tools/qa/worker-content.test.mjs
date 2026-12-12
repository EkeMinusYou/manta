import assert from 'node:assert/strict'
import test from 'node:test'
import { createJiti } from 'jiti'

const load = createJiti(import.meta.url, { fsCache: false })
const { sensitive } = load('../../src/main/worker-content.ts')
const blocked = (source, file = 'sample.ts', secrets) => sensitive(Buffer.from(source), secrets, file)

const indexed = name => `const ${name} = tokens[index] ?? ''`
const conditional = (fallback = '`/${item.action.name}`') => [
  'const token =',
  "  item.action.kind === 'insert'",
  '    ? item.action.text.trimEnd()',
  '    : ' + fallback
].join('\n')

function bridge(name, params, forwarded = params) {
  return `const api = {
    ${name}: (${params}) =>
      ipcRenderer.invoke('accounts:${name}', ${forwarded}) as Promise<AgyAuthSummary | null>,
  }`
}

const cases = [
  ['indexed reference', indexed('token')],
  ...['set', 'clear'].flatMap(verb => {
    const name = verb + 'AgyApiKey'
    const types = verb === 'set' ? 'target: LoginTarget, apiKey: string' : 'target: LoginTarget'
    const params = verb === 'set' ? 'target, apiKey' : 'target'
    return [
      [verb + ' signature', `interface Api { ${name}: (${types}) => Promise<AgyAuthSummary | null> }`],
      [verb + ' IPC', bridge(name, params)]
    ]
  }),
  ['conditional reference', conditional(), 'example.tsx']
]

for (const [label, source, file] of cases) {
  test(label, () => {
    assert.equal(blocked(source, file), false)
    // The same bytes still trigger the unqualified message and plain text scans.
    assert.equal(blocked(source, ''), true)
    assert.equal(blocked(source, 'example.txt'), true)
  })
}

const synthetic = 'fixture-value'
test('hardcoded, ambiguous and malformed input stays blocked', () => {
  for (const key of ['password', 'api_key', 'accessToken', 'client-secret', 'authorization', 'secret', 'token', 'setAgyApiKey']) {
    for (const value of [synthetic, JSON.stringify(synthetic), "'" + synthetic + "'", '`' + synthetic + '`']) {
      assert.equal(blocked(`const config = { "${key}": ${value} }`), true)
      assert.equal(blocked(`const ${key} = ${value}`), true)
    }
  }
  for (const source of [
    conditional(JSON.stringify(synthetic)),
    bridge('setAgyApiKey', 'target, apiKey', 'target, ' + JSON.stringify(synthetic)),
    indexed('token').replace("''", JSON.stringify(synthetic)),
    indexed('token') + ' +',
    '// ' + indexed('token'),
    'const text = ' + JSON.stringify(indexed('token'))
  ]) assert.equal(blocked(source), true)
  // Only TS/TSX have a reviewed AST allowance. Other formats fail closed.
  for (const file of ['sample.js', 'sample.jsx', 'sample.mjs', 'sample.cjs']) {
    assert.equal(blocked(indexed('token'), file), true)
    assert.equal(blocked(conditional(), file), true)
    assert.equal(blocked('const ' + 'pass' + 'word = ' + JSON.stringify(synthetic), file), true)
    assert.equal(blocked(indexed('token').replace("''", JSON.stringify(synthetic)), file), true)
    assert.equal(blocked(indexed('token') + ' +', file), true)
  }
})

test('scan the full buffer independently for each protection', () => {
  assert.equal(sensitive(Buffer.from([0xff,0x80]), [], 'photo.bin'), true)
  const source = indexed('token')
  assert.equal(blocked(source, 'sample.ts', ['tokens[index]']), true)
  const assignment = 'const password = ' + JSON.stringify(synthetic)
  for (const value of [
    assignment, '// \0', ['// -----BEGIN', 'PRIVATE KEY-----'].join(' '),
    ...['AKIA', 'ASIA', 'ghp_', 'github_pat_', 'sk-', 'xoxb-'].map(prefix => '// ' + prefix + 'A'.repeat(16))
  ]) {
    assert.equal(blocked(source + '\n' + value), true)
    assert.equal(blocked(value + '\n' + source), true)
  }
  assert.equal(blocked(source + '\n' + ' '.repeat(100000) + assignment), true)
})
