// Minimal React hook runtime for tools/qa/screen-scroll.test.cjs:
// one mounted instance at a time, slots in hook-call order. Only the
// three hooks use-screen-scroll.ts uses are provided.
let slots = []
let cursor = 0

function slot(init, factory) {
  const index = cursor++
  if (slots[index] === undefined) slots[index] = factory(init)
  return slots[index]
}

module.exports = {
  useRef(init) {
    return slot(init, (value) => ({ current: value }))
  },
  useState(init) {
    return slot(init, (value) => [
      typeof value === 'function' ? value() : value,
      () => {}
    ])
  },
  useCallback(fn) {
    cursor++
    return fn
  },
  __begin() {
    cursor = 0
  },
  __reset() {
    slots = []
    cursor = 0
  }
}
