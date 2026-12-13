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

// True when an expression can only yield a value that already exists at
// runtime: no string or template literal in it can be the assigned value
// (a computed member key is a lookup name, not the result). Anything else
// keeps the fail-closed behaviour.
function nonLiteral(node: Node): boolean {
  if (node.type === 'Identifier') return true
  if (node.type === 'TSAsExpression') return nonLiteral(node.expression)
  if (node.type === 'AwaitExpression') return nonLiteral(node.argument)
  if (node.type === 'MemberExpression') {
    return nonLiteral(node.object) &&
      (!node.computed || node.property.type === 'StringLiteral' || nonLiteral(node.property))
  }
  if (node.type === 'CallExpression') {
    return nonLiteral(node.callee) && node.arguments.every(arg => nonLiteral(arg))
  }
  if (node.type === 'LogicalExpression') {
    if (node.operator === '??') {
      return nonLiteral(node.left) &&
        (nonLiteral(node.right) || (node.right.type === 'StringLiteral' && node.right.value === ''))
    }
    return nonLiteral(node.left) && nonLiteral(node.right)
  }
  if (node.type === 'TemplateLiteral') {
    return node.quasis.every(quasi => /^\/?$/.test(quasi.value.raw)) &&
      node.expressions.every(expression => nonLiteral(expression))
  }
  if (node.type !== 'ConditionalExpression') return false
  const test = node.test
  return test.type === 'BinaryExpression' && test.operator === '===' && member(test.left) &&
    test.right.type === 'StringLiteral' && nonLiteral(node.consequent) && nonLiteral(node.alternate)
}

// A type annotation carrying a string/template literal type keeps its
// literal text in the file, so it is never merely a type name.
function containsLiteralType(node: unknown): boolean {
  if (Array.isArray(node)) return node.some(containsLiteralType)
  if (!node || typeof node !== 'object') return false
  const record = node as { type?: unknown }
  if (record.type === 'StringLiteral' || record.type === 'TemplateLiteral') return true
  return Object.entries(node).some(([key, value]) =>
    key !== 'loc' && key !== 'range' && key !== 'comments' && containsLiteralType(value))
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
        node.id.end != null && node.init && nonLiteral(node.init)) {
      ends.add(node.id.end)
    }
    if (node.type === 'ObjectProperty' &&
        !node.computed && node.key.type === 'Identifier' && node.key.end != null &&
        forwardsIpc(node.value)) {
      ends.add(node.key.end)
    }
    // An object property whose value is a runtime reference (a member
    // access or a member call over references) cannot be a literal
    // secret in the source, exactly like a declarator with such an
    // initializer (#105: options objects carrying a generated
    // endpoint token by reference). Literal values — quoted or not —
    // keep failing closed above.
    if (node.type === 'ObjectProperty' &&
        !node.computed && node.key.type === 'Identifier' && node.key.end != null &&
        nonLiteral(node.value)) {
      ends.add(node.key.end)
    }
    // Type positions never hold a runtime value: a parameter's type, a
    // type member or a type alias name. A default or initializer beside
    // a type keeps the fail-closed behaviour above/worker tests pin.
    if (node.type === 'TSPropertySignature' &&
        !node.computed && node.key.type === 'Identifier' && node.key.end != null &&
        (node.typeAnnotation == null || !containsLiteralType(node.typeAnnotation))) {
      ends.add(node.key.end)
    }
    if (node.type === 'TSTypeAliasDeclaration' && node.id.type === 'Identifier' &&
        node.id.end != null && !containsLiteralType(node.typeAnnotation)) {
      ends.add(node.id.end)
    }
    if (node.type === 'FunctionDeclaration' || node.type === 'FunctionExpression' ||
        node.type === 'ArrowFunctionExpression' || node.type === 'TSFunctionType' ||
        node.type === 'TSDeclareFunction') {
      const params = node.type === 'TSFunctionType' ? node.parameters : node.params
      for (const param of params) {
        // An identifier's span includes its type annotation, so the
        // name end the scanner matches is start plus the name length.
        if (param.type === 'Identifier' && param.start != null && param.typeAnnotation &&
            !containsLiteralType(param.typeAnnotation)) {
          ends.add(param.start + param.name.length)
        }
      }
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
