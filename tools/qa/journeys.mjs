#!/usr/bin/env node
// Manta journey walk-throughs (batch P, layer 2).
//
// The static rules (layer 1) read the source; journeys walk the built app
// the way a first-time user does, against the ui-check fixture home (a
// COPY — the shared fixtures are never mutated). Six journeys:
//
//   (a) create a bot and reach a sendable chat
//   (b) change model + effort from the composer chips
//   (c) edit a memory fact
//   (d) create a schedule
//   (e) dispatch a worker
//   (f) find where to re-login for a signed-out bot
//
// Every step asserts: the target control exists, it carries a Japanese
// accessible label (visible text, aria-label, or title), and interacting
// produces a visible state change (expected DOM state, or a changed
// innerText signature). A failed or awkward step is logged as a hole with
// journey + step + capture name — the journey continues where it can.
//
// The app build is the ui-check snapshot (~/workspace/manta/ui-check/app);
// run `sh ~/workspace/manta/ui-check/run.sh` first if it is stale.
// Screenshots land in docs/qa/shots/. Results JSON goes to
// tools/qa/journeys-results.json (consumed by run-all.mjs).
//
// Usage: node tools/qa/journeys.mjs [--only a,b,...]

import { spawn } from 'node:child_process'
import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const scaffoldRoot = resolve(here, '..', '..')
const UI_CHECK = resolve(scaffoldRoot, '..', 'ui-check')
const APP_DIR = process.env['MANTA_UI_APP'] ?? join(UI_CHECK, 'app')
const FIXTURES = process.env['MANTA_UI_FIXTURES'] ?? join(UI_CHECK, 'fixtures')
const SHOTS = join(scaffoldRoot, 'docs', 'qa', 'shots')
// A unique port per run: a dispatched worker's CLI shim can inherit
// the devtools socket and outlive the app, squatting on the port and
// making the next run's endpoint hang (observed in practice).
const PORT = Number(process.env['QA_CDP_PORT'] ?? 9300 + (process.pid % 400))

mkdirSync(SHOTS, { recursive: true })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const hasJapanese = (s) => /[\u3040-\u30ff\u3400-\u9fff]/.test(s ?? '')
const log = (...a) => console.log('[journeys]', ...a)

// ---------------------------------------------------------------- CDP client
async function waitForPageTarget(timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/json/list`, { signal: AbortSignal.timeout(3000) })
      const targets = await res.json()
      const page = targets.find((t) => t.type === 'page' && t.url.includes('index.html'))
      if (page) return page
    } catch { /* endpoint not up yet */ }
    await sleep(400)
  }
  throw new Error('renderer page target never appeared')
}

class Cdp {
  constructor(ws) {
    this.ws = ws
    this.nextId = 1
    this.pending = new Map()
    ws.addEventListener('message', (msg) => {
      const data = JSON.parse(msg.data)
      if (data.id && this.pending.has(data.id)) {
        const { resolve: res, reject: rej } = this.pending.get(data.id)
        this.pending.delete(data.id)
        if (data.error) rej(new Error(JSON.stringify(data.error)))
        else res(data.result)
      }
    })
  }
  send(method, params = {}) {
    const id = this.nextId++
    return new Promise((res, rej) => {
      // A hung renderer must fail the step, never stall the whole run
      // (the first version of this harness lost minutes to exactly that).
      const timer = setTimeout(() => {
        this.pending.delete(id)
        rej(new Error(`CDP ${method} timed out after 20s`))
      }, 20000)
      this.pending.set(id, {
        resolve: (v) => { clearTimeout(timer); res(v) },
        reject: (e) => { clearTimeout(timer); rej(e) }
      })
      this.ws.send(JSON.stringify({ id, method, params }))
    })
  }
  async evaluate(expression) {
    const result = await this.send('Runtime.evaluate', {
      expression, returnByValue: true, awaitPromise: true
    })
    if (result.exceptionDetails) {
      throw new Error('evaluate failed: ' + (result.exceptionDetails.exception?.description ?? ''))
    }
    return result.result.value
  }
  async screenshot(name) {
    const { data } = await this.send('Page.captureScreenshot', { format: 'png', fromSurface: true })
    writeFileSync(join(SHOTS, name), Buffer.from(data, 'base64'))
  }
}

// ------------------------------------------------------------- page helpers
const q = {
  exists: (sel) => `!!document.querySelector(${JSON.stringify(sel)})`,
  count: (sel) => `document.querySelectorAll(${JSON.stringify(sel)}).length`,
  text: (sel) => `(document.querySelector(${JSON.stringify(sel)})?.textContent ?? '').trim()`,
  signature: `document.body ? document.body.innerText.length + ':' + document.body.innerText.slice(0, 4000).split('').reduce((a, c) => (a * 31 + c.charCodeAt(0)) | 0, 7) : ''`,
  clickText: (sel, text) => `(() => {
    const els = [...document.querySelectorAll(${JSON.stringify(sel)})]
    const el = els.find((e) => e.textContent.includes(${JSON.stringify(text)}))
    if (!el) return false
    el.click()
    return true
  })()`,
  clickSel: (sel) => `(() => {
    const el = document.querySelector(${JSON.stringify(sel)})
    if (!el) return false
    el.click()
    return true
  })()`,
  // Accessible name of the first element matching sel: aria-label, title,
  // or visible text — what a user (or screen reader) would call it.
  nameOf: (sel) => `(() => {
    const el = document.querySelector(${JSON.stringify(sel)})
    if (!el) return null
    return (el.getAttribute('aria-label') || el.getAttribute('title') || el.textContent || '').trim()
  })()`,
  nameOfText: (sel, text) => `(() => {
    const els = [...document.querySelectorAll(${JSON.stringify(sel)})]
    const el = els.find((e) => e.textContent.includes(${JSON.stringify(text)}))
    if (!el) return null
    return (el.getAttribute('aria-label') || el.getAttribute('title') || el.textContent || '').trim()
  })()`,
  setValue: (sel, value) => `(() => {
    const el = document.querySelector(${JSON.stringify(sel)})
    if (!el) return false
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(value)})
    el.dispatchEvent(new Event('input', { bubbles: true }))
    el.dispatchEvent(new Event('change', { bubbles: true }))
    return el.value === ${JSON.stringify(value)}
  })()`
}

async function waitFor(cdp, expr, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    try {
      if (await cdp.evaluate(expr)) return true
    } catch { /* page navigating */ }
    if (Date.now() > deadline) return false
    await sleep(350)
  }
}

// ------------------------------------------------------------------- runner
const holes = []
const journeyResults = []

async function step(cdp, journey, s) {
  const rec = { journey: journey.id, step: s.name, ok: true, notes: [] }
  const fail = (kind, detail) => {
    rec.ok = false
    holes.push({
      source: 'journey', journey: journey.id, step: s.name, kind,
      detail, capture: s.shot ?? null
    })
    rec.notes.push(`${kind}: ${detail}`)
  }
  try {
    if (s.find && !(await waitFor(cdp, s.find, s.findTimeout ?? 5000))) {
      fail('missing-control', `control not found: ${s.findDesc ?? s.find}`)
      log(`HOLE [${journey.id}] ${s.name} — ${rec.notes.join('; ')}`)
      return rec
    }
    if (s.labelOf) {
      const name = await cdp.evaluate(s.labelOf)
      if (!name) fail('no-label', 'control has no accessible name (text / aria-label / title)')
      else if (!hasJapanese(name) && /[A-Za-z]{2,}/.test(name)) {
        fail('label-not-japanese', `accessible name is not Japanese: 「${name.slice(0, 60)}」`)
      }
    }
    const sigBefore = await cdp.evaluate(q.signature)
    if (s.shot) {
      // A screenshot timeout means a busy renderer, worth a note but
      // not a hole by itself — never let it fail or stall the step.
      try { await cdp.screenshot(`${s.shot}-before.png`) } catch { rec.notes.push('before-screenshot timed out (renderer busy)') }
    }
    if (s.act) {
      const acted = await cdp.evaluate(s.act)
      if (acted === false) fail('dead-control', 'the control was found but activating it returned false')
    }
    if (s.expect) {
      const okChange = await waitFor(cdp, s.expect, s.expectTimeout ?? 5000)
      if (!okChange) fail('no-visible-change', `expected state never appeared: ${s.expectDesc ?? s.expect}`)
    } else if (s.act && s.expectSignatureChange) {
      await sleep(700)
      const sigAfter = await cdp.evaluate(q.signature)
      if (sigAfter === sigBefore) fail('no-visible-change', 'DOM text signature unchanged after interacting')
    }
    if (s.shot) {
      try { await cdp.screenshot(`${s.shot}-after.png`) } catch { rec.notes.push('after-screenshot timed out (renderer busy)') }
    }
  } catch (err) {
    fail('step-error', String(err?.message ?? err).slice(0, 200))
  }
  log(`${rec.ok ? 'ok  ' : 'HOLE'} [${journey.id}] ${s.name}${rec.notes.length ? ' — ' + rec.notes.join('; ') : ''}`)
  return rec
}

// Radix menus/dropdowns open on pointerdown, not click — dispatch the
// real pointer sequence, the way ui-check/driver/capture.mjs does.
const radixOpen = (sel) => `(() => {
  const el = document.querySelector(${JSON.stringify(sel)})
  if (!el) return false
  el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }))
  el.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0 }))
  el.click()
  return true
})()`

// Between journeys: close any dialog/menu a failed step left open and
// return to the chat view, so one journey's failure cannot poison the
// next (a stuck creation dialog did exactly that in the first run).
async function resetUi(cdp) {
  try {
    for (let i = 0; i < 2; i++) {
      await cdp.evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
      await sleep(250)
    }
    await cdp.evaluate(`(() => {
      const dlg = document.querySelector('[data-slot="dialog-content"]')
      if (dlg) {
        const cancel = [...dlg.querySelectorAll('button')].find((e) => /キャンセル|閉じる/.test(e.textContent))
        if (cancel) { cancel.click(); return true }
      }
      return false
    })()`)
    await sleep(400)
    await cdp.evaluate(q.clickText('button', 'チャットに戻る'))
    await sleep(400)
    // Last resort: if the previous journey left the app somewhere with
    // no bot list at all (a live dispatch can keep a session churning),
    // reload the renderer and wait for the fixture bots again.
    const hasBots = await cdp.evaluate(`document.querySelectorAll('.bot-item').length`)
    if (!hasBots) {
      await cdp.send('Page.reload', { ignoreCache: false }).catch(() => {})
      await waitFor(cdp, `document.querySelectorAll('.bot-item').length >= 2`, 20000)
      await sleep(600)
    }
  } catch { /* best effort */ }
}

async function runJourney(cdp, journey) {
  log(`--- journey ${journey.id}: ${journey.title}`)
  await resetUi(cdp)
  const rec = { id: journey.id, title: journey.title, steps: [] }
  for (const s of journey.steps(cdp)) {
    rec.steps.push(await step(cdp, journey, s))
    await sleep(300)
  }
  journeyResults.push(rec)
}

// ----------------------------------------------------------------- journeys
const selectBot = (name) => ({
  name: `select bot ${name}`,
  find: q.exists('.bot-item'),
  act: q.clickText('.bot-item', name),
  expect: `document.querySelector('.chat-header')?.textContent.includes(${JSON.stringify(name)})`,
  expectDesc: 'chat header shows the selected bot'
})

const journeys = [
  {
    id: 'a',
    title: 'Create a bot and reach a sendable chat',
    steps: () => [
      {
        name: 'open the new-bot dialog',
        // Batch AK: the full-width new-bot button survives only in
        // the zero-bot state; with bots present the dialog opens from
        // the Bots header's + menu （新規ボットまたはグループ → 新規 Bot),
        // the path ui-check/driver/capture.mjs takes.
        find: q.exists('aside button[aria-label="新規ボットまたはグループ"]'),
        labelOf: q.nameOf('aside button[aria-label="新規ボットまたはグループ"]'),
        act: `(async () => {
          const trigger = document.querySelector('aside button[aria-label="新規ボットまたはグループ"]')
          if (!trigger) return false
          trigger.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }))
          trigger.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0 }))
          trigger.click()
          await new Promise((r) => setTimeout(r, 600))
          const item = [...document.querySelectorAll('[data-slot="dropdown-menu-item"]')]
            .find((e) => e.textContent.trim() === '新規ボット')
          if (!item) return false
          item.click()
          return true
        })()`,
        expect: q.exists('[data-slot="dialog-content"]'),
        expectDesc: 'creation dialog opens',
        shot: 'j-a1-dialog'
      },
      {
        name: 'type a bot name',
        // The dialog's first input overall is the avatar file input; the
        // name field is the first visible text input.
        find: `[...document.querySelectorAll('[data-slot="dialog-content"] input')].some((i) => !['file', 'checkbox', 'hidden'].includes(i.type))`,
        findDesc: 'a text input for the bot name',
        act: `(() => {
          const el = [...document.querySelectorAll('[data-slot="dialog-content"] input')].find((i) => !['file', 'checkbox', 'hidden'].includes(i.type))
          if (!el) return false
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, 'qa-journey-bot')
          el.dispatchEvent(new Event('input', { bubbles: true }))
          el.dispatchEvent(new Event('change', { bubbles: true }))
          return el.value === 'qa-journey-bot'
        })()`,
        expect: `[...document.querySelectorAll('[data-slot="dialog-content"] input')].some((i) => i.value === 'qa-journey-bot')`,
        expectDesc: 'name input holds the typed name'
      },
      {
        name: 'submit creation',
        find: q.exists('[data-slot="dialog-content"] button'),
        act: `(() => {
          const btns = [...document.querySelectorAll('[data-slot="dialog-content"] button')]
          const el = btns.find((e) => /作成|追加/.test(e.textContent) && !e.disabled)
          if (!el) return false
          el.scrollIntoView()
          el.click()
          return true
        })()`,
        expect: `![...document.querySelectorAll('[data-slot="dialog-content"]')].length || [...document.querySelectorAll('.bot-item')].some((e) => e.textContent.includes('qa-journey-bot'))`,
        expectDesc: 'dialog closes or the new bot appears in the sidebar',
        expectTimeout: 8000,
        shot: 'j-a3-created'
      },
      {
        name: 'open the new bot',
        find: q.exists('.bot-item'),
        act: q.clickText('.bot-item', 'qa-journey-bot'),
        expect: q.exists('.composer textarea'),
        expectDesc: 'composer textarea exists for the new bot'
      },
      {
        name: 'composer is sendable after typing',
        find: q.exists('.composer textarea'),
        act: q.setValue('.composer textarea', 'こんにちは、QA ジャーニーです'),
        expect: `(() => {
          const b = document.querySelector('.composer button[aria-label="送信"]')
          return !!b && !b.disabled
        })()`,
        expectDesc: 'send button enables once text is present (message is NOT sent)'
      }
    ]
  },
  {
    id: 'b',
    title: 'Change model + effort from the composer chips',
    steps: () => [
      selectBot('claude-main'),
      {
        name: 'open the model chip menu',
        find: q.exists('.model-chip'),
        labelOf: q.nameOf('.model-chip'),
        act: radixOpen('.model-chip'),
        expect: q.exists('[data-slot="dropdown-menu-content"]'),
        expectDesc: 'model menu opens',
        shot: 'j-b1-model-menu'
      },
      {
        name: 'pick a different model',
        find: q.exists('[data-slot="dropdown-menu-radio-item"]'),
        act: `(() => {
          const chip = document.querySelector('.model-chip')?.textContent.trim()
          const items = [...document.querySelectorAll('[data-slot="dropdown-menu-radio-item"]')]
          const el = items.find((e) => e.textContent.trim() && e.textContent.trim() !== chip && !e.textContent.includes('既定'))
          if (!el) return false
          el.click()
          return true
        })()`,
        expect: `!document.querySelector('[data-slot="dropdown-menu-content"]')`,
        expectDesc: 'menu closes after picking a model',
        shot: 'j-b2-model-picked'
      },
      {
        name: 'open the effort chip menu',
        find: q.exists('.effort-chip'),
        findDesc: '.effort-chip (effort picker next to the model chip)',
        labelOf: q.nameOf('.effort-chip'),
        act: radixOpen('.effort-chip'),
        expect: q.exists('[data-slot="dropdown-menu-content"]'),
        expectDesc: 'effort menu opens',
        shot: 'j-b3-effort-menu'
      },
      {
        name: 'pick an effort level',
        find: q.exists('[data-slot="dropdown-menu-radio-item"]'),
        act: `(() => {
          const items = [...document.querySelectorAll('[data-slot="dropdown-menu-radio-item"]')]
          const el = items.find((e) => e.textContent.trim() && !e.textContent.includes('既定'))
          if (!el) return false
          el.click()
          return true
        })()`,
        expect: `!document.querySelector('[data-slot="dropdown-menu-content"]')`,
        expectDesc: 'menu closes after picking an effort'
      }
    ]
  },
  {
    id: 'c',
    title: 'Edit a memory fact',
    steps: () => [
      selectBot('claude-main'),
      {
        name: 'open the bot panel',
        find: q.exists('.chat-header'),
        act: `(() => {
          if (document.querySelector('.bot-panel')) return true
          const b = document.querySelector('.app-titlebar button[aria-label="ボットパネル"]')
          if (!b) return false
          b.click()
          return true
        })()`,
        expect: q.exists('.bot-panel'),
        expectDesc: 'right bot panel is open'
      },
      {
        // Batch AL: the panel's settings place is the drill-in view;
        // the facts live on its memory page, opened from the gear.
        name: 'open the panel settings place',
        find: q.exists('.bot-panel [data-bot-panel-gear]'),
        labelOf: q.nameOf('.bot-panel [data-bot-panel-gear]'),
        act: q.clickSel('.bot-panel [data-bot-panel-gear]'),
        expect: `!!document.querySelector('[data-panel-settings] [data-settings-screen="root"]')`,
        expectDesc: 'settings place opens at the drill-in root',
        shot: 'j-c1-panel-settings'
      },
      {
        name: 'open the memory page',
        find: q.exists('.bot-panel [data-settings-page="memory"]'),
        labelOf: q.nameOf('.bot-panel [data-settings-page="memory"]'),
        act: q.clickSel('.bot-panel [data-settings-page="memory"]'),
        expect: `!!document.querySelector('[data-settings-screen="memory"]') && document.querySelector('.bot-panel').textContent.includes('テストは必ず実機でも確認する')`,
        expectDesc: 'memory page renders the fixture facts',
        shot: 'j-c1b-memory-page'
      },
      {
        name: 'open the fact editor',
        find: `(() => {
          const screen = document.querySelector('[data-settings-screen="memory"]')
          return !!screen && [...screen.querySelectorAll('button')].some((e) => e.textContent.trim() === '編集')
        })()`,
        findDesc: 'an 編集 control on a memory fact',
        act: `(() => {
          const screen = document.querySelector('[data-settings-screen="memory"]')
          const el = screen ? [...screen.querySelectorAll('button')].find((e) => e.textContent.trim() === '編集') : null
          if (!el) return false
          el.click()
          return true
        })()`,
        expect: `!!document.querySelector('[data-slot="dialog-content"] textarea, [data-slot="dialog-content"] input')`,
        expectDesc: 'editor dialog with a text field opens',
        shot: 'j-c2-editor'
      },
      {
        name: 'save an edited fact',
        find: `!!document.querySelector('[data-slot="dialog-content"] textarea, [data-slot="dialog-content"] input')`,
        act: `(() => {
          const el = document.querySelector('[data-slot="dialog-content"] textarea') || document.querySelector('[data-slot="dialog-content"] input')
          if (!el) return false
          const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
          Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, el.value + '（QA確認）')
          el.dispatchEvent(new Event('input', { bubbles: true }))
          const btn = [...document.querySelectorAll('[data-slot="dialog-content"] button')].find((e) => /保存|更新/.test(e.textContent) && !e.disabled)
          if (!btn) return false
          btn.click()
          return true
        })()`,
        expect: `!document.querySelector('[data-slot="dialog-content"]') && document.querySelector('.bot-panel').textContent.includes('QA確認')`,
        expectDesc: 'dialog closes and the edited fact shows in the panel',
        expectTimeout: 8000,
        shot: 'j-c3-saved'
      }
    ]
  },
  {
    id: 'd',
    title: 'Create a schedule',
    steps: () => [
      selectBot('claude-main'),
      {
        // Batch AD/AP: bot settings open from the panel's own gear
        // (the chat header carries none); the shell is entered from
        // the sidebar.
        name: 'open settings',
        find: q.exists('.sidebar button'),
        labelOf: q.nameOfText('.sidebar button', '設定'),
        act: q.clickText('.sidebar button', '設定'),
        expect: q.exists('.settings-view-shell'),
        expectDesc: 'settings shell opens',
        shot: 'j-d1-settings'
      },
      {
        // Batch AL: the shell's bot page is the same drill-in view;
        // schedules live on its schedules page.
        name: 'open the bot settings page',
        find: q.exists('nav button'),
        act: q.clickText('nav button', 'claude-main'),
        expect: `!!document.querySelector('.settings-view-shell [data-settings-screen="root"]')`,
        expectDesc: 'bot settings page renders (drill-in root)',
        shot: 'j-d1b-bot-page'
      },
      {
        name: 'open the schedules page',
        find: q.exists('.settings-view-shell [data-settings-page="schedules"]'),
        labelOf: q.nameOf('.settings-view-shell [data-settings-page="schedules"]'),
        act: q.clickSel('.settings-view-shell [data-settings-page="schedules"]'),
        expect: `!!document.querySelector('.settings-view-shell input[placeholder="スケジュールの名前"]')`,
        expectDesc: 'schedules page renders (schedule form present)',
        shot: 'j-d1c-schedules-page'
      },
      {
        // The add form is always inline at the bottom of the
        // schedules page — there is no separate "open" affordance; the
        // スケジュールを追加 button is the submit, disabled until the
        // name and prompt are filled.
        name: 'the inline add form is on the page',
        find: `!!document.querySelector('.settings-view-shell input[placeholder="スケジュールの名前"]')`,
        findDesc: 'inline schedule name input on the bot settings page',
        labelOf: q.nameOfText('.settings-view-shell button', 'スケジュールを追加'),
        act: `(() => {
          const el = document.querySelector('.settings-view-shell input[placeholder="スケジュールの名前"]')
          if (!el) return false
          el.scrollIntoView({ block: 'center' })
          return true
        })()`,
        expect: `!!document.querySelector('.settings-view-shell textarea[placeholder="実行するプロンプト"], .settings-view-shell input[placeholder="実行するプロンプト"]')`,
        expectDesc: 'prompt field sits with the name input (multiline since batch BN-5, cluster C §6)',
        shot: 'j-d2-form'
      },
      {
        name: 'fill and save the schedule',
        find: `!!document.querySelector('.settings-view-shell input[placeholder="スケジュールの名前"]')`,
        findDesc: 'schedule name input',
        act: `(() => {
          const scope = document.querySelector('.settings-view-shell')
          if (!scope) return false
          const set = (el, v) => {
            const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
            Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, v)
            el.dispatchEvent(new Event('input', { bubbles: true }))
          }
          const name = scope.querySelector('input[placeholder="スケジュールの名前"]')
          const prompt = scope.querySelector('input[placeholder="実行するプロンプト"], textarea[placeholder="実行するプロンプト"]')
          if (!name || !prompt) return false
          set(name, 'qa-schedule')
          set(prompt, 'QA ジャーニーの確認')
          const btn = [...scope.querySelectorAll('button')].find((e) => e.textContent.includes('スケジュールを追加') && !e.disabled)
          if (!btn) return false
          btn.click()
          return true
        })()`,
        expect: `[...document.querySelectorAll('.settings-view-shell [data-settings-row]')].some((e) => e.textContent.includes('qa-schedule')) || document.body.innerText.includes('qa-schedule')`,
        expectDesc: 'the new schedule appears in the list',
        expectTimeout: 8000,
        shot: 'j-d3-created'
      },
      {
        name: 'back to chat',
        find: q.exists('button'),
        act: q.clickText('button', 'チャットに戻る'),
        expect: q.exists('.composer'),
        expectDesc: 'chat view returns'
      }
    ]
  },
  {
    id: 'e',
    title: 'Dispatch a worker',
    steps: () => [
      selectBot('claude-main'),
      {
        name: 'open the dispatch panel',
        find: q.exists('button.dispatch-toggle'),
        labelOf: q.nameOf('button.dispatch-toggle'),
        act: q.clickSel('button.dispatch-toggle'),
        expect: q.exists('.dispatch-panel'),
        expectDesc: 'dispatch form opens',
        shot: 'j-e1-form'
      },
      {
        name: 'form fields are labeled in Japanese',
        find: q.exists('.dispatch-panel select, .dispatch-panel button[role="combobox"], .dispatch-panel textarea'),
        findDesc: 'worker/project selects and the task box',
        act: `(() => {
          const panel = document.querySelector('.dispatch-panel')
          if (!panel) return false
          const text = panel.textContent
          return text.includes('ワーカーに作業を依頼') && !!panel.querySelector('textarea[placeholder*="ワーカーへの作業内容"]')
        })()`,
        expectDesc: 'panel title and task placeholder are Japanese'
      },
      {
        name: 'fill the dispatch task',
        find: q.exists('.dispatch-panel textarea, .dispatch-panel input'),
        act: `(() => {
          const el = document.querySelector('.dispatch-panel textarea') || document.querySelector('.dispatch-panel input')
          if (!el) return false
          const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
          Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, 'QA ジャーニー: リポジトリの状態を確認して')
          el.dispatchEvent(new Event('input', { bubbles: true }))
          return true
        })()`,
        expect: `(document.querySelector('.dispatch-panel textarea')?.value ?? document.querySelector('.dispatch-panel input')?.value ?? '').includes('QA ジャーニー')`,
        expectDesc: 'task text is in the form'
      },
      {
        // Submitting starts a live worker run, which cannot complete in
        // the fixture environment (dummy credentials; the fixture codex
        // shim waits at a sign-in URL). What a first-time user needs —
        // and what this step asserts — is visible feedback: a worker
        // card, an honest error line, or a running turn. Completion of
        // the run itself is real-machine-only.
        name: 'submit the dispatch and get visible feedback',
        find: q.exists('.dispatch-panel button'),
        act: `(() => {
          const btns = [...document.querySelectorAll('.dispatch-panel button')]
          const el = btns.find((e) => e.textContent.includes('依頼する') && !e.disabled)
          if (!el) return false
          el.click()
          return true
        })()`,
        expect: `!!(document.querySelector('.worker-card') || document.querySelector('.dispatch-panel .form-error') || document.querySelector('.composer button[aria-label="停止"]'))`,
        expectDesc: 'a worker card, an error line, or a running turn appears after submitting',
        expectTimeout: 15000,
        shot: 'j-e2-dispatched'
      }
    ]
  },
  {
    id: 'f',
    title: 'Find where to re-login for a signed-out bot',
    steps: () => [
      selectBot('codex-sub'),
      {
        name: 'a login path is visible or one click away',
        find: `!!(document.querySelector('.login-panel') || document.querySelector('.account-menu-trigger'))`,
        findDesc: 'login panel, or the header account menu that carries the login actions',
        act: `(() => {
          if (document.querySelector('.login-panel')) return true
          const t = document.querySelector('.account-menu-trigger')
          if (!t) return false
          t.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }))
          t.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0 }))
          return true
        })()`,
        expect: `!!(document.querySelector('.login-panel') || [...document.querySelectorAll('[data-slot="dropdown-menu-item"]')].some((e) => e.textContent.includes('ログイン')))`,
        expectDesc: 'login panel, or a menu item offering ログイン',
        shot: 'j-f1-login-path'
      },
      {
        // The action item is ログインする / ログインし直す — a finder
        // matching bare ログイン also matches the account switcher's
        // （未ログイン） badge and clicks the wrong row (run 3 did).
        name: 'open the login panel',
        find: `!!(document.querySelector('.login-panel') || [...document.querySelectorAll('[data-slot="dropdown-menu-item"]')].some((e) => /ログイン(する|し直す)/.test(e.textContent)))`,
        findDesc: 'ログインする menu item (or the panel already open)',
        labelOf: `(() => {
          const el = [...document.querySelectorAll('[data-slot="dropdown-menu-item"]')].find((e) => /ログイン(する|し直す)/.test(e.textContent))
          return el ? el.textContent.trim() : (document.querySelector('.login-panel') ? 'ログインパネル表示中' : null)
        })()`,
        act: `(() => {
          if (document.querySelector('.login-panel')) return true
          const el = [...document.querySelectorAll('[data-slot="dropdown-menu-item"]')].find((e) => /ログイン(する|し直す)/.test(e.textContent))
          if (!el) return false
          el.click()
          return true
        })()`,
        expect: q.exists('.login-panel'),
        expectDesc: 'the login panel opens (sign-in URL / code entry)',
        shot: 'j-f2-login-panel'
      }
    ]
  }
]

// --------------------------------------------------------------------- main
async function main() {
  // Hard watchdog: no single run may exceed ~8 minutes, whatever the
  // app under test does.
  setTimeout(() => {
    console.error('[journeys] watchdog: exceeded 8 minutes, forcing exit')
    process.exit(2)
  }, 8 * 60 * 1000).unref()
  const onlyArg = process.argv.find((a) => a.startsWith('--only'))
  const only = onlyArg ? onlyArg.split('=')[1]?.split(',') ?? process.argv[process.argv.indexOf(onlyArg) + 1]?.split(',') : null
  const selected = only ? journeys.filter((j) => only.includes(j.id)) : journeys
  // The dispatch journey starts live agent processes that cannot finish
  // in the fixture environment and can leave the app churning — it runs
  // last so it can never poison another journey.
  selected.sort((x, y) => (x.id === 'e' ? 1 : 0) - (y.id === 'e' ? 1 : 0))

  const workHome = join(tmpdir(), `manta-qa-home-${process.pid}`)
  rmSync(workHome, { recursive: true, force: true })
  cpSync(join(FIXTURES, 'manta-home'), workHome, { recursive: true })
  // The create-bot journey needs a clean slate for its assertions; the
  // shared fixture resets from capture.mjs do not apply to this copy, and
  // a copy is disposable by construction.

  const electronBin = join(APP_DIR, 'node_modules', '.bin', 'electron')
  const env = {
    ...process.env,
    MANTA_HOME: workHome,
    ELECTRON_DISABLE_SANDBOX: '1',
    PATH: `${join(FIXTURES, 'bin')}:${process.env['PATH'] ?? ''}`
  }
  log('launching app under xvfb (snapshot:', APP_DIR + ')')
  const child = spawn(
    'xvfb-run',
    ['-a', '-s', '-screen 0 1400x1000x24', electronBin, `--remote-debugging-port=${PORT}`, APP_DIR],
    { env, stdio: ['ignore', 'pipe', 'pipe'], detached: true }
  )
  child.stderr.on('data', (d) => process.stderr.write('[app] ' + d))
  const cleanup = () => {
    try { process.kill(-child.pid, 'SIGTERM') } catch { /* already gone */ }
    setTimeout(() => { try { process.kill(-child.pid, 'SIGKILL') } catch { /* already gone */ } }, 2500).unref()
  }
  process.on('exit', cleanup)

  let harnessError = null
  try {
    const target = await waitForPageTarget()
    const ws = new WebSocket(target.webSocketDebuggerUrl)
    await new Promise((res, rej) => {
      ws.addEventListener('open', res, { once: true })
      ws.addEventListener('error', rej, { once: true })
    })
    const cdp = new Cdp(ws)
    await cdp.send('Page.enable')
    await cdp.send('Runtime.enable')
    const ready = await waitFor(cdp, `document.querySelectorAll('.bot-item').length >= 2`, 25000)
    if (!ready) throw new Error('fixture bots never rendered')
    await sleep(800)
    for (const journey of selected) await runJourney(cdp, journey)
    ws.close()
  } catch (err) {
    harnessError = String(err?.message ?? err)
    console.error('[journeys] harness error:', harnessError)
  } finally {
    cleanup()
    rmSync(workHome, { recursive: true, force: true })
  }

  const out = { generatedAt: new Date().toISOString(), harnessError, journeys: journeyResults, holes }
  writeFileSync(join(here, 'journeys-results.json'), JSON.stringify(out, null, 2) + '\n')
  log(`${holes.length} hole(s) across ${journeyResults.length} journey(ies)`)
  process.exit(harnessError ? 2 : holes.length ? 1 : 0)
}

main()
