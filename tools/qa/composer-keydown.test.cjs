// Compile with node_modules/.bin/tsc --ignoreConfig src/renderer/src/lib/composer-keydown.ts --target es2022 --module commonjs --skipLibCheck --outDir out/composer-test
// Then run node --test tools/qa/composer-keydown.test.cjs
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { interceptComposerKeyDown } = require('../../out/composer-test/composer-keydown.js')

function press({ start = 2, end = start, composing = false, markdown = true, ...keys } = {}) {
  const calls = []
  const event = {
    key: 'b',
    ctrlKey: true,
    preventDefault: () => calls.push('prevent'),
    currentTarget: {
      value: '前日本後',
      selectionStart: start,
      selectionEnd: end,
      ownerDocument: { execCommand: (...args) => calls.push(args) },
      setSelectionRange: (...args) => calls.push(args)
    },
    ...keys
  }
  return [interceptComposerKeyDown(event, composing, markdown), calls]
}

test('Ctrl+B requests native backward deletion even with Markdown disabled', () => {
  for (const markdown of [true, false]) {
    assert.deepEqual(press({ markdown }), [true, ['prevent', ['delete']]])
  }
  assert.deepEqual(press({ start: 0 }), [true, ['prevent']])
})

test('Ctrl+B wraps and reselects only the selected text', () => {
  assert.deepEqual(press({ start: 1, end: 3 }), [
    true, ['prevent', ['insertText', false, '**日本**'], [3, 5]]
  ])
  assert.deepEqual(press({ start: 1, end: 3, markdown: false }), [false, []])
})

test('IME keeps its keys without preventDefault or editing', () => {
  for (const state of [{ composing: true }, { nativeEvent: { isComposing: true } }, { keyCode: 229 }]) {
    assert.deepEqual(press(state), [true, []])
    assert.deepEqual(press({ ...state, end: 3 }), [true, []])
    assert.deepEqual(press({ ...state, key: 'Enter', ctrlKey: false }), [true, []])
  }
})

test('other shortcuts continue to the existing handlers', () => {
  for (const keys of [{ ctrlKey: false, metaKey: true }, { altKey: true }, { shiftKey: true }, { key: 'i' }]) {
    assert.deepEqual(press(keys), [false, []])
  }
})
