// Dedicated worker entry. Only bundled code runs in Node. The reviewed driver
// and the candidate have separate WASM memories and exchange bounded JSON.
import { parentPort, workerData } from 'node:worker_threads'
import { stripTypeScriptTypes } from 'node:module'
import { newQuickJSWASMModuleFromVariant, type QuickJSContext, type QuickJSHandle } from 'quickjs-emscripten-core'
import variant from '@jitl/quickjs-singlefile-cjs-release-sync'
import type { LocalSuite } from '../integration-local'

async function isolate() {
  const module = await newQuickJSWASMModuleFromVariant(variant)
  const vm = module.newContext()
  const deadline = performance.now() + 2000
  vm.runtime.setMemoryLimit(16 * 1024 * 1024)
  vm.runtime.setMaxStackSize(512 * 1024)
  vm.runtime.setInterruptHandler(() => performance.now() >= deadline)
  return vm
}

// Do not dump guest exceptions, arbitrary objects or stack traces to Node.
function take(result: ReturnType<QuickJSContext['evalCode']>): QuickJSHandle {
  if (result.error) {
    result.error.dispose()
    throw new Error('Guest evaluation failed.')
  }
  return result.value
}

function text(vm: QuickJSContext, value: QuickJSHandle): string {
  if (vm.typeof(value) !== 'string') throw new Error('Expected serialized value.')
  const result = vm.getString(value)
  if (result.length > 64 * 1024) throw new Error('Oversized guest response.')
  return result
}

function candidate(vm: QuickJSContext, sources: LocalSuite['sources']) {
  const modules = new Map(sources.map(([path, source]) =>
    [path.slice(0, -3), stripTypeScriptTypes(source, { mode: 'strip' })]))
  // The IME helper also declares a React hook. No hook can run here.
  modules.set('react', 'export function useMemo(){throw Error()} export const useRef=useMemo')
  vm.runtime.setModuleLoader(name => {
    const source = modules.get(name)
    if (!source) throw new Error('Import outside the fixture.')
    return source
  })
  // Capture the transport intrinsics before running any candidate module.
  // Only the adapter sees the module namespace. No host callbacks are installed
  // in the program, including the driver's callCandidate entry point.
  const bind = take(vm.evalCode(`(() => {
    const {parse, stringify} = JSON
    const Dictionary = Map
    return modules => input => {
      const [index, name, args] = parse(input)
      if (name === 'workerEventPlan') args[1] = new Dictionary(args[1])
      const value = modules['m' + index][name](...args)
      if (name === 'commandPreview' && typeof value !== 'string') throw Error()
      if (name === 'isComposerComposing' && typeof value !== 'boolean') throw Error()
      if (name === 'appendDelivery') return stringify(args[0])
      if (name === 'workerEventPlan') return stringify([[...value.hidden], [...value.merged]])
      if (name === 'recoveredDispatches') return stringify([...value])
      if (name === 'reconcileProgress') return stringify([value === args[0], value])
      return stringify(value)
    }
  })()`))
  return bind.consume(fn => {
    const imports = sources.map(([path], i) =>
      'export * as m' + i + ' from ' + JSON.stringify(path.slice(0, -3)))
    return take(vm.evalCode(imports.join(';\n'), 'fixture.js', { type: 'module' }))
      .consume(exports => take(vm.callFunction(fn, vm.undefined, exports)))
  })
}

// Compatibility for just the synchronous, reviewed assertions in our manifest.
// The driver has no fs, real require, process, environment, network, or timers.
function driver(suite: LocalSuite) {
  return `(() => {
    const results = []
    let row
    const normalize = x => x instanceof Set ? [...x].sort() : x
    const assert = {
      equal: (x,y) => row.push(typeof x === 'object' ? [x === y, true] : [x,y]),
      deepEqual: (x,y) => row.push([normalize(x),normalize(y)])
    }
    function test(title, fn) {
      row = []
      results.push(row)
      if (fn() !== undefined) throw Error()
    }
    const paths = ${JSON.stringify(suite.sources.map(([path]) => '../../' + path))}
    function load(path) {
      const index = paths.indexOf(path)
      if (index < 0) throw Error()
      return new Proxy({}, {get: (_,name) => (...args) => {
        if (name === 'workerEventPlan') args[1] = [...args[1]]
        const output = JSON.parse(callCandidate(JSON.stringify([index,name,args])))
        if (name === 'appendDelivery') return void args[0].splice(0,args[0].length,...output)
        if (name === 'workerEventPlan') return {hidden:new Set(output[0]),merged:new Map(output[1])}
        if (name === 'recoveredDispatches') return new Set(output)
        if (name === 'reconcileProgress') {
          if (output[0] && JSON.stringify(args[0]) !== JSON.stringify(output[1])) throw Error()
          return output[0] ? args[0] : output[1]
        }
        return output
      }})
    }
    function require(name) {
      if (name === 'node:test') return {test}
      if (name === 'node:assert/strict') return assert
      if (name === 'jiti') return {createJiti:()=>load}
      throw Error()
    }
    {
      const __filename = 'fixture'
      ${suite.tests}
    }
    return JSON.stringify(results)
  })()`
}

async function execute(suite: LocalSuite) {
  const program = await isolate()
  const tests = await isolate()
  try {
    const invoke = candidate(program, suite.sources)
    try {
      tests.newFunction('callCandidate', input => {
        const result = program.newString(text(tests, input)).consume(arg =>
          take(program.callFunction(invoke, program.undefined, arg)))
        return result.consume(handle => tests.newString(text(program, handle)))
      }).consume(fn => tests.setProp(tests.global, 'callCandidate', fn))
      const report = take(tests.evalCode(driver(suite))).consume(handle => text(tests, handle))
      if (program.runtime.hasPendingJob() || tests.runtime.hasPendingJob()) throw new Error('Async result.')
      return JSON.parse(report)
    } finally {
      invoke.dispose()
    }
  } finally {
    tests.dispose()
    program.dispose()
  }
}

void execute(workerData).then(report => parentPort!.postMessage(report)).catch(() => { process.exitCode = 1 })
