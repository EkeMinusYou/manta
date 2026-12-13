// Issue #128: Home composer focus/selection retention across a
// question card. Pure-decision tests for
// src/renderer/src/lib/composer-question-focus.ts (the DOM wiring is
// exercised by tools/qa/question-composer-screen.cjs). Independent
// file by design: no shared list is appended to.
//
//   node --test tools/qa/composer-question-focus.test.cjs
const { test } = require('node:test')
const assert = require('node:assert/strict')
const load = require('jiti').createJiti(__filename, { fsCache: false })
const {
  captureComposerFocusSnapshot,
  clampComposerSelection,
  isComposerInertWhileQuestion,
  noteQuestionKeyDown,
  noteQuestionKeyUp,
  shouldRestoreComposerFocus,
  shouldSwallowHeldRepeat
} = load('../../src/renderer/src/lib/composer-question-focus.ts')

const scope = 'Studio\nmain'
const snap = (over = {}) => ({
  scopeKey: scope,
  focused: true,
  selectionStart: 2,
  selectionEnd: 5,
  composing: false,
  ...over
})

test('capture: clamps the range into the text and defaults a missing caret to the end', () => {
  assert.deepEqual(
    captureComposerFocusSnapshot({ value: 'あいうえお', selectionStart: null, selectionEnd: null }, scope, true, false),
    { scopeKey: scope, focused: true, selectionStart: 5, selectionEnd: 5, composing: false }
  )
  assert.deepEqual(
    captureComposerFocusSnapshot({ value: 'abc', selectionStart: 9, selectionEnd: 1 }, scope, true, true),
    { scopeKey: scope, focused: true, selectionStart: 3, selectionEnd: 3, composing: true }
  )
  // A selection wider than the text (draft shrank since capture) clamps both ends.
  assert.deepEqual(clampComposerSelection({ selectionStart: 4, selectionEnd: 9 }, 3), { start: 3, end: 3 })
  assert.deepEqual(clampComposerSelection({ selectionStart: -2, selectionEnd: 2 }, 5), { start: 0, end: 2 })
})

test('inert: only while a question stands and no IME composition is live', () => {
  assert.equal(isComposerInertWhileQuestion({ questionPending: true, composing: false }), true)
  // Mid-conversion the textarea must stay editable/focused: blurring
  // it would cancel the composition (Orca's handoff waits it out).
  assert.equal(isComposerInertWhileQuestion({ questionPending: true, composing: true }), false)
  assert.equal(isComposerInertWhileQuestion({ questionPending: false, composing: false }), false)
  assert.equal(isComposerInertWhileQuestion({ questionPending: false, composing: true }), false)
})

test('restore: focus returns only to the surface it left, when nothing else took it', () => {
  const base = { snapshot: snap(), scopeKey: scope, questionPending: false }
  // Body (focus fell out of the leaving card), the card itself, and
  // the composer node are the restorable set.
  for (const focusOwner of ['none', 'question', 'composer']) {
    assert.equal(shouldRestoreComposerFocus({ ...base, focusOwner }), true, focusOwner)
  }
  // The owner moved to another field/control: never steal it back.
  assert.equal(shouldRestoreComposerFocus({ ...base, focusOwner: 'other' }), false)
  // A follow-up question is already standing (continuous questions):
  // the composer must not flash-focus between cards.
  assert.equal(shouldRestoreComposerFocus({ ...base, questionPending: true, focusOwner: 'none' }), false)
  // Conversation switch / other bot: the snapshot names another surface.
  assert.equal(
    shouldRestoreComposerFocus({ ...base, scopeKey: 'Other\nmain', focusOwner: 'none' }),
    false
  )
  // The owner was never in the composer (or had already left it).
  assert.equal(
    shouldRestoreComposerFocus({ ...base, snapshot: snap({ focused: false }), focusOwner: 'none' }),
    false
  )
  assert.equal(shouldRestoreComposerFocus({ ...base, snapshot: null, focusOwner: 'none' }), false)
})

test('held keys: a press begun on the card swallows only its own auto-repeats', () => {
  const held = new Set()
  const ev = (key, over = {}) => ({ key, repeat: false, ...over })

  // Fresh unmodified press on the card is remembered.
  noteQuestionKeyDown(held, ev('1'))
  noteQuestionKeyDown(held, ev('Enter'))
  assert.deepEqual([...held].sort(), ['1', 'Enter'])

  // Its auto-repeats are swallowed (no insertion / pick / send after
  // focus returns); repeats of other keys are not the boundary's business.
  assert.equal(shouldSwallowHeldRepeat(held, ev('1', { repeat: true })), true)
  assert.equal(shouldSwallowHeldRepeat(held, ev('Enter', { repeat: true })), true)
  assert.equal(shouldSwallowHeldRepeat(held, ev('x', { repeat: true })), false)
  // A fresh press is never swallowed.
  assert.equal(shouldSwallowHeldRepeat(held, ev('1')), false)

  // Modified chords are never recorded and never swallowed: Ctrl+B/H
  // and friends keep their native paths on both sides of the boundary.
  noteQuestionKeyDown(held, ev('b', { ctrlKey: true }))
  assert.equal(held.has('b'), false)
  assert.equal(shouldSwallowHeldRepeat(held, ev('1', { repeat: true, ctrlKey: true })), false)
  assert.equal(shouldSwallowHeldRepeat(held, ev('1', { repeat: true, metaKey: true })), false)

  // Release forgets the key; a repeat arriving after release (the
  // composer saw the keyup) flows normally again.
  noteQuestionKeyUp(held, '1')
  assert.equal(shouldSwallowHeldRepeat(held, ev('1', { repeat: true })), false)

  // Repeats themselves never enter the set.
  noteQuestionKeyDown(held, ev('2', { repeat: true }))
  assert.equal(held.has('2'), false)
})
