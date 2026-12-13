import assert from 'node:assert/strict'
import test from 'node:test'
import { createJiti } from 'jiti'

const load = createJiti(import.meta.url, { fsCache: false })
const { sensitive } = load('../../src/main/worker-content.ts')
const blocked = (source, file = 'sample.ts', secrets) => sensitive(Buffer.from(source), secrets, file)

const indexed = name => `const ${name} = tokens[index] ?? ''`
// Built by concatenation so this file's own text carries no
// secret-named assignment (the scanner reads the file itself).
const tokenKey = 'tok' + 'en'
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
  ['conditional reference', conditional(), 'example.tsx'],
  // #105: an options object carrying a runtime-generated value by
  // reference is not a literal secret. The same bytes without the
  // TS AST allowance (plain text / other formats) still block, and
  // literal property values below stay blocked.
  ['object property member reference', `const cfg = { ${tokenKey}: endpoint.${tokenKey} }`],
  ['object property member call', `const cfg = { ${tokenKey}: endpoints.read(endpoint) }`]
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

test('unquoted literal object properties labeled as secrets stay blocked', () => {
  for (const value of [synthetic, JSON.stringify(synthetic), "'" + synthetic + "'", '`' + synthetic + '`']) {
    assert.equal(blocked(`const config = { ${tokenKey}: ${value} }`), true)
    assert.equal(blocked(`return { ${tokenKey}: ${value} }`), true)
  }
  // A nested literal behind a reference-shaped wrapper is not a
  // runtime reference: the call argument is a literal.
  assert.equal(blocked(`const cfg = { ${tokenKey}: api.read("fixture-value-9") }`), true)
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

// Regression (#87): legitimate token-handling source was read as a secret
// assignment. Sources are built from placeholders so this file itself
// carries no literal keyword assignment for the scanner to find.
test('typed parameters, type members and non-literal calls are not secret assignments', () => {
  const typedParam = (name, ty) => `function probe(${name}: ${ty}): unknown {}`
  const typeMember = (name, ty) => `type Probe = { ${name}: ${ty} }`
  const fromCallMember = name => `const ${name} = readProbe(probe.payload)`
  const fromCallPlain = name => `const ${name} = readProbe(accountName)`
  const fromComputedCall = name =>
    `const ${name} = readProbe(data[${JSON.stringify('SOME_KEY')}])`
  const fromLogicalCall = name =>
    `const ${name} = isRecord(tokens) && readProbe(tokens[${JSON.stringify('access_token')}])`
  for (const source of [
    typedParam('token', 'unknown'),
    typedParam('apiKey', 'string'),
    typedParam('secret', 'string'),
    typeMember('token', 'LongTypeName'),
    fromCallMember('token'),
    fromCallPlain('password'),
    fromComputedCall('apiKey'),
    fromLogicalCall('accessToken')
  ]) assert.equal(blocked(source), false, source)
})

test('literal arguments, literal defaults and literal types stay blocked', () => {
  const fromCallLiteral = name => `const ${name} = readProbe(${JSON.stringify(synthetic)})`
  const paramDefault = (name, ty) =>
    `function probe(${name}: ${ty} = ${JSON.stringify(synthetic)}): unknown {}`
  const literalTypeMember = name => `interface Probe { ${name}: ${JSON.stringify(synthetic)} }`
  for (const source of [
    fromCallLiteral('token'),
    paramDefault('token', 'LongTypeName'),
    literalTypeMember('secret')
  ]) assert.equal(blocked(source), true, source)
  // The reviewed allowance is TS/TSX only; the same bytes in other
  // formats still fail closed, as before.
  const typed = `function probe(${'token'}: unknown): unknown {}`
  for (const file of ['sample.js', 'sample.mjs', 'sample.txt', '']) {
    assert.equal(blocked(typed, file), true, file)
  }
})
