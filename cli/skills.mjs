// This directory ships beside the launcher target. No service, account or cwd lookup.
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('./skills/', import.meta.url))
const read = (...parts) => readFileSync(join(root, ...parts), 'utf8').trimEnd()

export function skillGuide([, command, name, ...extra], flags) {
  const get = command === 'get'
  const selectors = ['full', 'references', 'reference'].filter(key => flags.has(key))
  if ((!get && command !== 'list') || Boolean(name) !== get || extra.length ||
      selectors.length > Number(get) || [...flags].some(([key, value]) =>
        key === 'reference' ? typeof value !== 'string' :
          !['full', 'references', 'json'].includes(key) || value !== true)) {
    throw new Error('Use manta skills list or manta skills get <name> [--reference <name> | --references | --full] [--json]')
  }
  const print = (object, text) => console.log(flags.has('json') ? JSON.stringify(object, null, 2) : text)
  const names = Object.keys(JSON.parse(read('released-digests.json'))).sort()
  if (!get) {
    const topics = names.map(name => ({
      name, description: read(name, 'SKILL.md').match(/^description: (.+)$/m)?.[1] ?? ''
    }))
    return print({ topics }, topics.map(t => t.name + ': ' + t.description).join('\n'))
  }
  if (!names.includes(name)) throw new Error('Unknown bundled skill. Use manta skills list.')
  const references = readdirSync(join(root, name, 'references'), { withFileTypes: true })
    .filter(entry => entry.isFile() && /^[a-z0-9-]+\.md$/.test(entry.name))
    .map(entry => entry.name.slice(0, -3)).sort()
  if (flags.has('references')) return print({ name, references }, references.join('\n'))
  const load = key => read(name, 'references', key + '.md')
  if (flags.has('reference')) {
    const reference = flags.get('reference').replace(/^references\//, '').replace(/\.md$/, '')
    if (!references.includes(reference)) throw new Error('Unknown reference. Use --references.')
    const markdown = load(reference)
    return print({ name, reference, markdown }, markdown)
  }
  const full = flags.has('full')
  const markdown = [read(name, 'GUIDE.md'), ...(full ? references.map(load) : [])].join('\n\n---\n\n')
  print({ name, full, markdown }, markdown)
}
