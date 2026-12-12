// node --test tools/qa/composer-keydown.test.cjs
const { test } = require('node:test')
const assert = require('node:assert/strict')
const load = require('jiti').createJiti(__filename, { fsCache: false })
const { isComposerComposing } = load('../../src/renderer/src/lib/composer-keydown.ts')

test('Ctrl+B and other macOS editing chords remain native with and without selection', () => {
  for (const key of 'abdefhknoptvy') {
    for (const selectionEnd of [0, 2]) {
      const event = { key, ctrlKey: true, currentTarget: { selectionStart: 0, selectionEnd } }
      assert.equal(isComposerComposing(event, false), false)
    }
  }
})

test('IME owns composition, including Enter with keyCode 229', () => {
  for (const key of ['Enter', 'b']) {
    assert.equal(isComposerComposing({key}, true), true)
    assert.equal(isComposerComposing({key, nativeEvent: {isComposing:true}}, false), true)
    assert.equal(isComposerComposing({key, keyCode:229}, false), true)
    assert.equal(isComposerComposing({key, metaKey:true}, false), false)
  }
})
