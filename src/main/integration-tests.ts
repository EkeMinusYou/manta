// Test inputs are committed bytes. Do not import, compile or run repository code.
import { parse } from '@babel/parser'
import { createPublicKey, verify } from 'node:crypto'
import { keyPlaceholders } from '../shared/locales'

function requireTest(ok: unknown): asserts ok {
  if (!ok) throw new Error('Local integration test failed.')
}

// The same catalog contract as the localization regression suite. Only
// exported string dictionaries qualify, even if other code would parse.
function catalog(source: Buffer) {
  const { program } = parse(source.toString('utf8'), { sourceType: 'module', plugins: ['typescript'] })
  requireTest(!program.directives.length && program.body.length === 2)
  const dictionaries = new Map<string, Map<string, string>>()
  for (const statement of program.body) {
    requireTest(statement.type === 'ExportNamedDeclaration' &&
      statement.declaration?.type === 'VariableDeclaration' && statement.declaration.kind === 'const' &&
      statement.declaration.declarations.length === 1)
    const { id, init } = statement.declaration.declarations[0]
    requireTest(id.type === 'Identifier' && init?.type === 'ObjectExpression')
    const entries = new Map<string, string>()
    for (const prop of init.properties) {
      requireTest(prop.type === 'ObjectProperty' && !prop.computed && prop.key.type === 'StringLiteral' &&
        prop.value.type === 'StringLiteral' && prop.key.value !== '__proto__' &&
        !entries.has(prop.key.value) && prop.value.value.trim())
      entries.set(prop.key.value, prop.value.value)
    }
    dictionaries.set(id.name, entries)
  }
  const ja = dictionaries.get('ja')
  const en = dictionaries.get('en')
  requireTest(ja && en && ja.size > 0 && ja.size === en.size)
  for (const [key, value] of ja) {
    const translated = en.get(key)
    requireTest(translated && keyPlaceholders(value).sort().join(',') === keyPlaceholders(translated).sort().join(','))
  }
  return ja
}

export const catalogPath = 'src/shared/locale-data.ts'

export function testCatalog(base: Buffer, candidate: Buffer): void {
  const previous = catalog(base)
  const next = catalog(candidate)
  for (const [key, value] of previous) requireTest(next.get(key) === value)
}

export function testPublicKey(encoded: string) {
  if (typeof encoded !== 'string' || !/^[A-Za-z0-9+/]{59}=$/.test(encoded)) {
    throw new Error('Expected a Base64 Ed25519 SPKI public key.')
  }
  const key = createPublicKey({ key: Buffer.from(encoded, 'base64'), format: 'der', type: 'spki' })
  requireTest(key.asymmetricKeyType === 'ed25519' && key.export({ format: 'der', type: 'spki' }).toString('base64') === encoded)
  return key
}

export function verifyTestPass(key: string, proof: Buffer, botId: string, project: string,
  workerId: string, taskId: string, base: string, sha: string): void {
  const payload = JSON.stringify(['manta-tests-v1', botId, project, workerId, taskId, base, sha, 'pass'])
  requireTest(proof.length === 64 && verify(null, Buffer.from(payload), testPublicKey(key), proof))
}
