// Bundled into Electron main from electron-vite's locked Babel dependencies.
// Only parse source. Never load a checkout's compiler configuration or plugins.
import { isUtf8 } from 'node:buffer'
import { parse } from '@babel/parser'
import { traverseFast, type Node } from '@babel/types'

function member(node: Node): boolean {
  if (node.type !== 'MemberExpression') return false
  return node.property.type === 'Identifier' &&
    (node.object.type === 'Identifier' || member(node.object))
}

function runtimeValue(node: Node): boolean {
  if (member(node)) return true
  if (node.type === 'LogicalExpression' && node.operator === '??') {
    return member(node.left) && node.right.type === 'StringLiteral' && node.right.value === ''
  }
  if (node.type === 'CallExpression' && node.arguments.length === 0 &&
      node.callee.type === 'MemberExpression' && !node.callee.computed &&
      node.callee.property.type === 'Identifier' && /^trim(?:Start|End)?$/.test(node.callee.property.name)) {
    return member(node.callee.object)
  }
  if (node.type === 'TemplateLiteral') {
    return node.expressions.length === 1 && member(node.expressions[0]) &&
      /^\/?$/.test(node.quasis[0].value.raw) && node.quasis[1].value.raw === ''
  }
  if (node.type !== 'ConditionalExpression') return false
  const test = node.test
  return test.type === 'BinaryExpression' && test.operator === '===' && member(test.left) &&
    test.right.type === 'StringLiteral' && runtimeValue(node.consequent) && runtimeValue(node.alternate)
}

function forwardsIpc(node: Node): boolean {
  if (node.type !== 'ArrowFunctionExpression') return false
  const call = node.body.type === 'TSAsExpression' ? node.body.expression : node.body
  if (call.type !== 'CallExpression' || call.callee.type !== 'MemberExpression') return false
  const { object, property, computed } = call.callee
  const [channel, ...args] = call.arguments
  return !computed && object.type === 'Identifier' && object.name === 'ipcRenderer' &&
    property.type === 'Identifier' && property.name === 'invoke' &&
    channel?.type === 'StringLiteral' && /^[\w-]+:[\w-]+$/.test(channel.value) &&
    args.length === node.params.length && args.every((arg, i) => {
      const param = node.params[i]
      return param.type === 'Identifier' && arg.type === 'Identifier' && arg.name === param.name
    })
}

// The scanner also matches suffixes of longer identifiers. Match the exact
// identifier end offset so comments, strings and nearby assignments stay covered.
function nonLiteralEnds(text: string, tsx: boolean): Set<number> {
  const tree = parse(text, { sourceType: 'module', plugins: tsx ? ['typescript', 'jsx'] : ['typescript'] })
  const ends = new Set<number>()
  traverseFast(tree, node => {
    if (node.type === 'VariableDeclarator' && node.id.type === 'Identifier' &&
        node.id.end != null && node.init && runtimeValue(node.init)) {
      ends.add(node.id.end)
    }
    if ((node.type === 'TSPropertySignature' || node.type === 'ObjectProperty') &&
        !node.computed && node.key.type === 'Identifier' && node.key.end != null &&
        (node.type === 'TSPropertySignature'
          ? node.typeAnnotation?.typeAnnotation.type === 'TSFunctionType'
          : forwardsIpc(node.value))) {
      ends.add(node.key.end)
    }
  })
  return ends
}

export function sensitive(data: Buffer, secrets?: string[], file = ''): boolean {
  if (!isUtf8(data) || data.includes(0) || secrets?.some(value => value && data.includes(value))) return true
  const text = data.toString('utf8')
  if (/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----|(?:AKIA|ASIA)[A-Z0-9]{16}|(?:gh[pousr]_|github_pat_|sk-|xox[baprs]-)[\w-]{16,}/i.test(text)) return true

  // Look ahead without consuming the value, which may itself contain another match.
  const assignment = /(?:password|api[_-]?key|access[_-]?token|client[_-]?secret|authorization|secret|token)(?=["']?\s*[:=]\s*["']?[^\s"'{}]{8,})/gi
  let allowed: Set<number> | undefined
  for (const match of text.matchAll(assignment)) {
    if (!/\.tsx?$/.test(file)) return true
    try {
      allowed ??= nonLiteralEnds(text, file.endsWith('.tsx'))
    } catch {
      return true
    }
    if (!allowed.has(match.index + match[0].length)) return true
  }
  return false
}
