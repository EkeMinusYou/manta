// node --test tools/qa/screen-scroll.test.cjs
// Screen scroll keeping (#88 reopened): a worker conversation
// selected from the sidebar lands at its tail (pinScreenScrollToBottom
// for the remount a switch causes, scrollToBottom for re-selecting
// the open one), late content growth keeps a following reader pinned
// (the async-history / late-image case), and a reader who scrolled
// up by hand is never pulled back by arriving content. Screens that
// are not re-selected keep their saved detached position on remount,
// as Home and the settings surfaces do (section 90).
//
// The hook runs against a minimal fake React/DOM (fixtures/
// screen-scroll-fake-react.cjs): clamped scrollTop, manual scroll
// events, a fireable ResizeObserver and rAF queue. The full
// interaction is exercised in the built app by
// worker-conversation-screen.cjs.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { join } = require('node:path')
const load = require('jiti').createJiti(__filename, {
  fsCache: false,
  alias: { react: join(__dirname, 'fixtures', 'screen-scroll-fake-react.cjs') }
})
const fakeReact = require('./fixtures/screen-scroll-fake-react.cjs')
const { pinScreenScrollToBottom, useScreenScroll } = load(
  '../../src/renderer/src/use-screen-scroll.ts'
)

const observers = []
global.ResizeObserver = class {
  constructor(callback) {
    this.callback = callback
    this.active = true
    observers.push(this)
  }
  observe() {}
  disconnect() {
    this.active = false
  }
}

const rafQueue = []
global.requestAnimationFrame = (callback) => {
  rafQueue.push(callback)
  return rafQueue.length
}
global.cancelAnimationFrame = (id) => {
  rafQueue[id - 1] = null
}
function flushRaf() {
  for (const callback of rafQueue.splice(0)) callback?.()
}
function fireResize() {
  for (const observer of observers) if (observer.active) observer.callback()
}

function fakeEl(scrollHeight, clientHeight) {
  let top = 0
  const listeners = new Map()
  const el = {
    scrollHeight,
    clientHeight,
    firstElementChild: {},
    addEventListener(type, fn) {
      listeners.set(type, [...(listeners.get(type) ?? []), fn])
    },
    removeEventListener(type, fn) {
      listeners.set(type, (listeners.get(type) ?? []).filter((fn_) => fn_ !== fn))
    },
    fireScroll() {
      for (const fn of [...(listeners.get('scroll') ?? [])]) fn()
    }
  }
  // Browsers clamp scrollTop to the scrollable range.
  Object.defineProperty(el, 'scrollTop', {
    get: () => top,
    set: (value) => {
      top = Math.min(Math.max(0, value), Math.max(0, el.scrollHeight - el.clientHeight))
    }
  })
  return el
}

function renderScreen(key, transcript = true) {
  fakeReact.__reset()
  fakeReact.__begin()
  return useScreenScroll(key, transcript)
}

test('first attach follows the tail and growth keeps it pinned', () => {
  const screen = renderScreen('t-follow')
  const el = fakeEl(1000, 200)
  const detach = screen.attach(el)
  assert.equal(el.scrollTop, 800)
  el.scrollHeight = 2000
  fireResize()
  assert.equal(el.scrollTop, 1800)
  detach()
})

test('a manual scroll-up detaches and arriving content does not pull back; scrollToBottom resumes following', () => {
  const screen = renderScreen('t-detach')
  const el = fakeEl(2000, 200)
  const detach = screen.attach(el)
  assert.equal(el.scrollTop, 1800)

  el.scrollTop = 100
  el.fireScroll()
  assert.equal(screen.followRef.current, false)

  el.scrollHeight = 3000
  fireResize()
  assert.equal(el.scrollTop, 100, 'growth pulled a detached reader')

  screen.scrollToBottom()
  assert.equal(screen.followRef.current, true)
  assert.equal(el.scrollTop, 2800)
  el.fireScroll()

  el.scrollHeight = 4000
  fireResize()
  assert.equal(el.scrollTop, 3800, 'following reader was not pinned to late growth')
  detach()
})

test('remount without a pin restores the detached offset; pinScreenScrollToBottom lands at the tail', () => {
  const first = renderScreen('t-remount')
  const el = fakeEl(4000, 200)
  const detachFirst = first.attach(el)
  el.scrollTop = 300
  el.fireScroll()
  detachFirst()

  const restored = renderScreen('t-remount')
  const elRestored = fakeEl(4000, 200)
  const detachRestored = restored.attach(elRestored)
  assert.equal(elRestored.scrollTop, 300)
  flushRaf()
  assert.equal(elRestored.scrollTop, 300)
  detachRestored()

  pinScreenScrollToBottom('t-remount')
  const pinned = renderScreen('t-remount')
  const elPinned = fakeEl(4000, 200)
  pinned.attach(elPinned)
  assert.equal(elPinned.scrollTop, 3800)
})

test('scrollToBottom during a settling detached restore cancels the pending offset', () => {
  const first = renderScreen('t-settle')
  const el = fakeEl(1000, 200)
  const detachFirst = first.attach(el)
  el.scrollTop = 100
  el.fireScroll()
  detachFirst()

  const settling = renderScreen('t-settle')
  const elShort = fakeEl(150, 200)
  const detach = settling.attach(elShort)
  assert.equal(settling.followRef.current, false)
  settling.scrollToBottom()
  flushRaf()
  elShort.scrollHeight = 2000
  fireResize()
  assert.equal(elShort.scrollTop, 1800, 'the pending restore pulled the view back up')
  detach()
})

test('a non-transcript screen starts at the top and scrollToBottom still follows', () => {
  const screen = renderScreen('t-plain', false)
  const el = fakeEl(1000, 200)
  const detach = screen.attach(el)
  assert.equal(screen.followRef.current, false)
  assert.equal(el.scrollTop, 0)
  screen.scrollToBottom()
  assert.equal(el.scrollTop, 800)
  detach()
})
