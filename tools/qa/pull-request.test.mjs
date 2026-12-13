// Simulated verification for host-side pull-request creation (#105):
// the explicit-request grammar, request/target validation, and the
// full createPullRequest flow against a fake host port — normal,
// approval, permission denied, target mismatch, blocked files, no
// changes, push failure + retry, existing-PR duplicate, ambiguous
// create, in-flight and ledger deduplication — plus the real
// per-task socket endpoint and the real workspace MCP launcher
// forwarding to it. No network, no remote, no credentials, no real
// push or PR. Run: node --test tools/qa/pull-request.test.mjs
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createConnection } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createJiti } from 'jiti'

const load = createJiti(import.meta.url, { fsCache: false })
const {
  createPullRequest, isExplicitPullRequestRequest, parseGitHubRepoSlug, parsePullRequestInput,
  parsePullRequestUrl, PullRequestError, servePullRequestEndpoint, singlePushSlug
} = load('../../src/main/pull-request.ts')
const { toolLauncher } = load('../../src/main/workspace-tools.ts')

const HEAD = 'a'.repeat(40)
const HEAD2 = 'b'.repeat(40)
const BASE_SHA = '0'.repeat(40)
let counter = 0
const nextBranch = () => 'manta/sample/wk-20261213000000-' + String(++counter).padStart(4, '0')

function fakeHost(branch, overrides = {}) {
  const calls = []
  const state = { sha: overrides.preview?.head ?? HEAD }
  const host = {
    calls,
    target: async () => {
      calls.push('target')
      if (overrides.targetError) throw overrides.targetError
      if (overrides.targetQueue?.length)
        return overrides.targetQueue.length > 1 ? overrides.targetQueue.shift() : overrides.targetQueue[0]
      return overrides.target ?? { repo: 'EkeMinusYou/manta', branch, base: 'main', baseSha: BASE_SHA }
    },
    preview: async (files) => {
      calls.push(['preview', files])
      return overrides.preview ?? { head: HEAD, base: BASE_SHA, ahead: true, files: [], blocked: [] }
    },
    commit: async (message, files) => {
      calls.push(['commit', message, files])
      if (overrides.commitError) throw overrides.commitError
      const outcome = overrides.commit ?? { sha: HEAD2, files: files ?? ['src/a.ts'], blocked: [] }
      if (outcome.sha) state.sha = outcome.sha
      return outcome
    },
    headSubject: async () => 'fixture subject',
    headSha: async () => {
      calls.push('headSha')
      return overrides.headShaValue ?? state.sha
    },
    checkHistory: async (sha, baseSha) => {
      calls.push(['checkHistory', sha, baseSha])
      if (overrides.historyError) throw overrides.historyError
    },
    push: async (sha) => {
      calls.push(['push', sha])
      if (overrides.pushError) throw overrides.pushError
    },
    findPr: async () => {
      calls.push('findPr')
      return overrides.findPr ? overrides.findPr() : null
    },
    createPr: async (args) => {
      calls.push(['createPr', args])
      if (overrides.createError) throw overrides.createError
      return { url: 'https://github.com/EkeMinusYou/manta/pull/42' }
    }
  }
  return host
}

function ctxFor(branch, extra = {}) {
  return {
    branch,
    explicit: true,
    active: () => true,
    recordPr: () => true,
    ...extra
  }
}

const names = (host) => host.calls.map((call) => Array.isArray(call) ? call[0] : call)

// --- explicit-request grammar ---------------------------------------------

test('explicit PR requests in any wording qualify', () => {
  for (const text of [
    'PRを作成して',
    'プルリクエストを作成しておいてください',
    'PRを出しておいて',
    'この修正でPRを作って',
    'create a pull request for this',
    'open a PR',
    'please submit a pull request'
  ]) assert.equal(isExplicitPullRequestRequest(text), true, text)
})

test('questions, negations, quotations and implementation-only briefs never qualify', () => {
  for (const text of [
    '',
    '   ',
    '修正してテストして',
    'PRを作成してもいいですか',
    'まだPRは作成しないで',
    'PRは作らないこと',
    '「PRを作成して」',
    '> PRを作成して',
    '終わったらPRを作成する予定',
    '終わったらPRを出して',
    'PRの作り方を教えて'
  ]) assert.equal(isExplicitPullRequestRequest(text), false, text)
})

// --- target and input validation -------------------------------------------

test('github slug parsing accepts only github.com remotes', () => {
  assert.equal(parseGitHubRepoSlug('https://github.com/EkeMinusYou/manta.git'), 'EkeMinusYou/manta')
  assert.equal(parseGitHubRepoSlug('git@github.com:EkeMinusYou/manta.git'), 'EkeMinusYou/manta')
  assert.equal(parseGitHubRepoSlug('ssh://git@github.com/owner/repo'), 'owner/repo')
  assert.equal(parseGitHubRepoSlug('https://gitlab.com/owner/repo'), null)
  assert.equal(parseGitHubRepoSlug('https://token@github.com/owner/repo'), null)
  assert.equal(parseGitHubRepoSlug('https://github.com/owner'), null)
  assert.equal(parseGitHubRepoSlug('https://github.com/owner/repo/extra'), null)
  assert.equal(parsePullRequestUrl('https://github.com/EkeMinusYou/manta/pull/42', 'ekeminusyou/manta')?.number, 42)
  assert.equal(parsePullRequestUrl('https://github.com/other/manta/pull/42', 'EkeMinusYou/manta'), null)
})

test('a single push destination matching origin is required', () => {
  assert.equal(singlePushSlug(['https://github.com/EkeMinusYou/manta.git'], 'EkeMinusYou/manta'), 'EkeMinusYou/manta')
  assert.equal(singlePushSlug([ ], 'EkeMinusYou/manta'), null)
  assert.equal(singlePushSlug([
    'https://github.com/EkeMinusYou/manta.git',
    'https://github.com/EkeMinusYou/manta.git'
  ], 'EkeMinusYou/manta'), null)
  assert.equal(singlePushSlug(['git@github.com:other/manta.git'], 'EkeMinusYou/manta'), null)
})

test('worker-supplied targets and malformed fields are invalid requests', async () => {
  const branch = nextBranch()
  for (const input of [
    { repo: 'other/repo' },
    { branch: 'main' },
    { base: 'develop' },
    { title: '-flag' },
    { title: 'x'.repeat(257) },
    { draft: 'yes' },
    { files: ['a.ts', 'a.ts'] },
    { files: [] },
    'title only'
  ]) {
    const host = fakeHost(branch)
    const result = await createPullRequest(host, ctxFor(branch), input)
    assert.equal(result.ok, false, JSON.stringify(input))
    assert.equal(result.code, 'invalid_request', JSON.stringify(input))
    assert.deepEqual(names(host), [], 'host is never consulted for an invalid request')
  }
  assert.throws(() => parsePullRequestInput({ head: 'x' }), PullRequestError)
})

// --- the creation flow ------------------------------------------------------

test('normal flow with pending files: commit, push, lookup, create — in order', async () => {
  const branch = nextBranch()
  const host = fakeHost(branch, {
    preview: { head: HEAD, base: '0'.repeat(40), ahead: false, files: ['src/a.ts'], blocked: [] }
  })
  let approvals = 0
  const result = await createPullRequest(host, ctxFor(branch, {
    approve: async () => { approvals++; return false }
  }), { title: 'Add a', body: 'because', draft: true })
  assert.equal(approvals, 0, 'an explicit owner request needs no second approval')
  assert.deepEqual(result, {
    ok: true, created: true, duplicate: false,
    url: 'https://github.com/EkeMinusYou/manta/pull/42', number: 42,
    repo: 'EkeMinusYou/manta', branch, base: 'main', sha: HEAD2,
    title: 'Add a', draft: true, itemLinked: true
  })
  assert.deepEqual(names(host),
    ['target', 'preview', 'commit', 'target', 'headSha', 'checkHistory', 'push', 'findPr', 'createPr'])
  const pushed = host.calls.find((call) => Array.isArray(call) && call[0] === 'push')
  assert.equal(pushed[1], HEAD2, 'pushes the fixed approved sha, not a moving branch name')
  const history = host.calls.find((call) => Array.isArray(call) && call[0] === 'checkHistory')
  assert.deepEqual(history.slice(1), [HEAD2, BASE_SHA])
  const create = host.calls.find((call) => Array.isArray(call) && call[0] === 'createPr')
  assert.deepEqual(create[1], { repo: 'EkeMinusYou/manta', branch, base: 'main', title: 'Add a', body: 'because', draft: true })
})

test('ahead-only flow needs no host commit and defaults the title from the head', async () => {
  const branch = nextBranch()
  const host = fakeHost(branch)
  const result = await createPullRequest(host, ctxFor(branch), {})
  assert.equal(result.ok, true)
  assert.equal(result.sha, HEAD)
  assert.equal(result.title, 'fixture subject')
  assert.ok(!names(host).includes('commit'))
})

test('resumed task: start head already carries the branch commits, yet the PR is created (#131)', async () => {
  const branch = nextBranch()
  // The follow-up task starts at the previous task's committed head:
  // preview.base === preview.head and the task-relative ahead is
  // false, with a clean tree. The old gate failed this as
  // no_changes before ever checking the base-relative diff.
  const host = fakeHost(branch, {
    preview: { head: HEAD, base: HEAD, ahead: false, files: [], blocked: [] }
  })
  const result = await createPullRequest(host, ctxFor(branch), { title: 'Resumed work' })
  assert.equal(result.ok, true, JSON.stringify(result))
  assert.equal(result.created, true)
  assert.equal(result.sha, HEAD, 'no host commit: the branch commits are the PR')
  assert.ok(!names(host).includes('commit'))
  const historyCalls = host.calls.filter((call) => Array.isArray(call) && call[0] === 'checkHistory')
  assert.deepEqual(historyCalls[0].slice(1), [HEAD, BASE_SHA],
    'the gate asks the host port for the diff from the common ancestor of base and head')
  const pushed = host.calls.find((call) => Array.isArray(call) && call[0] === 'push')
  assert.equal(pushed[1], HEAD)
})

test('ledger: a resumed-task retry at the same sha returns before the changes gate (#131)', async () => {
  const branch = nextBranch()
  const overrides = {}
  const host = fakeHost(branch, overrides)
  const first = await createPullRequest(host, ctxFor(branch), {})
  assert.equal(first.ok, true)
  const callsAfterFirst = host.calls.length
  // A follow-up task in the same process: start head == head, clean
  // tree, and even a history port that would now report no_changes
  // (the base has since merged the branch). The ledger entry for
  // this exact sha is answered first — no gate, push or create.
  overrides.preview = { head: HEAD, base: HEAD, ahead: false, files: [], blocked: [] }
  overrides.historyError = new PullRequestError('no_changes', 'history', 'merged since')
  const second = await createPullRequest(host, ctxFor(branch), {})
  assert.equal(second.ok, true, JSON.stringify(second))
  assert.equal(second.duplicate, true)
  assert.equal(second.url, first.url)
  const retryCalls = names(host).slice(callsAfterFirst)
  assert.ok(!retryCalls.includes('checkHistory') && !retryCalls.includes('push') && !retryCalls.includes('createPr'))
})

test('resumed retry after a pushed-but-uncreated attempt re-fetches the existing PR, never recreates (#131)', async () => {
  const branch = nextBranch()
  let found = false
  const overrides = {
    preview: { head: HEAD, base: HEAD, ahead: false, files: [], blocked: [] },
    createError: new PullRequestError('pr_create_failed', 'create', 'transport died'),
    findPr: () => found ? {
      number: 11, url: 'https://github.com/EkeMinusYou/manta/pull/11', state: 'OPEN', draft: false, title: 'made it'
    } : null
  }
  const host = fakeHost(branch, overrides)
  // A previous task (or a lost ledger after a restart) pushed the
  // branch, but creation never confirmed: nothing is recorded.
  const first = await createPullRequest(host, ctxFor(branch), {})
  assert.equal(first.ok, false)
  assert.equal(first.code, 'pr_create_failed')
  assert.equal(names(host).filter((name) => name === 'push').length, 1)
  // The resumed task retries: same start head, same sha. The push is
  // an up-to-date no-op in reality, the lookup finds the open PR the
  // first attempt actually made, and no second create is issued.
  found = true
  overrides.createError = undefined
  const second = await createPullRequest(host, ctxFor(branch), {})
  assert.equal(second.ok, true, JSON.stringify(second))
  assert.equal(second.created, false)
  assert.equal(second.duplicate, true)
  assert.equal(second.number, 11)
  assert.equal(names(host).filter((name) => name === 'createPr').length, 1, 'exactly one create across both attempts')
  assert.equal(names(host).filter((name) => name === 'push').length, 2, 'the retry re-pushes the fixed sha (never force)')
})

test('a merged or closed existing PR is not returned as the open duplicate', async () => {
  for (const state of ['MERGED', 'CLOSED']) {
    const branch = nextBranch()
    const host = fakeHost(branch, {
      findPr: () => ({ number: 7, url: 'https://github.com/EkeMinusYou/manta/pull/7', state, draft: false, title: 'already there' })
    })
    const result = await createPullRequest(host, ctxFor(branch), {})
    assert.equal(result.ok, true, state)
    assert.equal(result.created, true, state + ': only OPEN counts as the existing PR; gh remains the authority for the rest')
    assert.equal(result.number, 42, state)
  }
})

test('permission denied: approval refused stops before push and create (commit stays local)', async () => {
  const branch = nextBranch()
  const host = fakeHost(branch, {
    preview: { head: HEAD, base: '0'.repeat(40), ahead: false, files: ['src/a.ts'], blocked: [] }
  })
  let seen
  const result = await createPullRequest(host, ctxFor(branch, {
    explicit: false,
    approve: async (preview) => { seen = preview; return false }
  }), { title: 'Nope' })
  assert.deepEqual(result, {
    ok: false, code: 'permission_denied', stage: 'approval',
    message: 'Pull request creation needs the owner\'s approval for this task (the brief did not explicitly request one).'
  })
  assert.deepEqual(seen, {
    repo: 'EkeMinusYou/manta', branch, base: 'main', title: 'Nope', draft: false,
    files: ['src/a.ts'], aheadSha: HEAD2
  }, 'the owner approves the exact post-commit sha')
  assert.deepEqual(names(host), ['target', 'preview', 'commit'])
})

test('approval granted when the brief did not explicitly request a PR', async () => {
  const branch = nextBranch()
  const host = fakeHost(branch)
  const result = await createPullRequest(host, ctxFor(branch, { explicit: false, approve: async () => true }), {})
  assert.equal(result.ok, true)
})

test('target mismatch: unverifiable scope, foreign branch and non-github origin', async () => {
  for (const overrides of [
    { targetError: new PullRequestError('target_mismatch', 'verify', 'no origin') },
    { target: { repo: 'EkeMinusYou/manta', branch: 'manta/other/wk-x', base: 'main', baseSha: BASE_SHA } },
    { target: { repo: 'gitlab.com/owner/repo', branch: nextBranch(), base: 'main', baseSha: BASE_SHA } }
  ]) {
    const branch = overrides.target?.branch && overrides.target.branch.startsWith('manta/sample')
      ? overrides.target.branch : nextBranch()
    // Foreign-branch case: ctx branch is ours, target names another.
    const ctxBranch = overrides.target && overrides.target.branch !== branch ? branch : branch
    const host = fakeHost(ctxBranch, overrides)
    const result = await createPullRequest(host, ctxFor(ctxBranch), {})
    assert.equal(result.ok, false)
    assert.equal(result.code, 'target_mismatch', JSON.stringify(overrides.target ?? overrides.targetError?.message))
    assert.ok(!names(host).includes('push') && !names(host).includes('createPr'))
  }
})

test('post-approval replacement of the head is refused before push', async () => {
  const branch = nextBranch()
  const host = fakeHost(branch, {
    preview: { head: HEAD, base: BASE_SHA, ahead: false, files: ['src/a.ts'], blocked: [] },
    headShaValue: 'c'.repeat(40)
  })
  const result = await createPullRequest(host, ctxFor(branch, { explicit: false, approve: async () => true }), {})
  assert.equal(result.ok, false)
  assert.equal(result.code, 'target_mismatch')
  assert.ok(!names(host).includes('push') && !names(host).includes('createPr'))
})

test('a repository change at re-verification is refused before push', async () => {
  const branch = nextBranch()
  const host = fakeHost(branch, {
    targetQueue: [
      { repo: 'EkeMinusYou/manta', branch, base: 'main', baseSha: BASE_SHA },
      { repo: 'EkeMinusYou/other', branch, base: 'main', baseSha: BASE_SHA }
    ]
  })
  const result = await createPullRequest(host, ctxFor(branch), {})
  assert.equal(result.ok, false)
  assert.equal(result.code, 'target_mismatch')
  assert.ok(!names(host).includes('push') && !names(host).includes('createPr'))
})

test('extra or rewritten history beyond the approved base is refused before push', async () => {
  const branch = nextBranch()
  const host = fakeHost(branch, {
    historyError: new PullRequestError('target_mismatch', 'history', 'not a linear descendant')
  })
  const result = await createPullRequest(host, ctxFor(branch), {})
  assert.equal(result.ok, false)
  assert.equal(result.code, 'target_mismatch')
  assert.equal(result.stage, 'history')
  assert.ok(!names(host).includes('push') && !names(host).includes('createPr'))
})

test('no changes and blocked files are structured refusals', async () => {
  const branchA = nextBranch()
  // (#131) The gate is no longer preview.ahead (task-start-relative):
  // the host port reports an empty substantive diff from the common
  // ancestor of base and head as no_changes from checkHistory.
  const hostA = fakeHost(branchA, {
    preview: { head: HEAD, base: HEAD, ahead: false, files: [], blocked: [] },
    historyError: new PullRequestError('no_changes', 'history', 'no substantive changes from the common ancestor')
  })
  const none = await createPullRequest(hostA, ctxFor(branchA), {})
  assert.equal(none.ok, false)
  assert.equal(none.code, 'no_changes')
  assert.equal(none.stage, 'history')
  assert.ok(!names(hostA).includes('push') && !names(hostA).includes('createPr') && !names(hostA).includes('commit'))

  const branchB = nextBranch()
  const blocked = [{ reason: 'possible secret or binary file', files: ['src/secret-like.ts'] }]
  const hostB = fakeHost(branchB, {
    preview: { head: HEAD, base: '0'.repeat(40), ahead: false, files: [], blocked }
  })
  const refused = await createPullRequest(hostB, ctxFor(branchB), {})
  assert.equal(refused.ok, false)
  assert.equal(refused.code, 'blocked_files')
  assert.deepEqual(refused.blocked, blocked)
  assert.ok(!names(hostB).includes('commit') && !names(hostB).includes('push'))
})

test('an existing open PR for the branch is returned, never recreated', async () => {
  const branch = nextBranch()
  const host = fakeHost(branch, {
    findPr: () => ({ number: 7, url: 'https://github.com/EkeMinusYou/manta/pull/7', state: 'OPEN', draft: true, title: 'already there' })
  })
  const result = await createPullRequest(host, ctxFor(branch), {})
  assert.equal(result.ok, true)
  assert.equal(result.created, false)
  assert.equal(result.duplicate, true)
  assert.equal(result.number, 7)
  assert.equal(result.title, 'already there')
  assert.ok(!names(host).includes('createPr'))
})

test('push failure creates nothing, and the retry creates exactly once', async () => {
  const branch = nextBranch()
  const overrides = { pushError: new PullRequestError('push_failed', 'push', 'push failed') }
  const host = fakeHost(branch, overrides)
  const first = await createPullRequest(host, ctxFor(branch), {})
  assert.equal(first.ok, false)
  assert.equal(first.code, 'push_failed')
  assert.ok(!names(host).includes('createPr'))

  overrides.pushError = undefined
  // The retry sees the branch already pushed and no PR yet: lookup
  // first, then one create. (Ledger holds nothing — push failed.)
  const second = await createPullRequest(host, ctxFor(branch), {})
  assert.equal(second.ok, true)
  assert.equal(second.created, true)
  assert.equal(names(host).filter((name) => name === 'createPr').length, 1)
  assert.equal(names(host).filter((name) => name === 'push').length, 2)
})

test('ambiguous create failure re-checks GitHub and returns the PR it made', async () => {
  const branch = nextBranch()
  let lookups = 0
  const host = fakeHost(branch, {
    createError: new PullRequestError('pr_create_failed', 'create', 'transport died'),
    findPr: () => (++lookups === 1 ? null : {
      number: 9, url: 'https://github.com/EkeMinusYou/manta/pull/9', state: 'OPEN', draft: false, title: 'made it'
    })
  })
  const result = await createPullRequest(host, ctxFor(branch), {})
  assert.equal(result.ok, true)
  assert.equal(result.duplicate, true)
  assert.equal(result.number, 9)
})

test('create failure with no PR found is a structured pr_create_failed', async () => {
  const branch = nextBranch()
  const host = fakeHost(branch, {
    createError: new PullRequestError('pr_create_failed', 'create', 'GitHub did not create the pull request.')
  })
  const result = await createPullRequest(host, ctxFor(branch), {})
  assert.equal(result.ok, false)
  assert.equal(result.code, 'pr_create_failed')
})

test('ledger: a retry at the same sha returns the recorded PR without pushing again', async () => {
  const branch = nextBranch()
  const overrides = {}
  const host = fakeHost(branch, overrides)
  const first = await createPullRequest(host, ctxFor(branch), {})
  assert.equal(first.ok, true)
  const callsAfterFirst = host.calls.length
  const second = await createPullRequest(host, ctxFor(branch), {})
  assert.equal(second.ok, true)
  assert.equal(second.duplicate, true)
  assert.equal(second.url, first.url)
  assert.ok(!names(host).slice(callsAfterFirst).includes('push'), 'no second push at the recorded sha')
  assert.ok(!names(host).slice(callsAfterFirst).includes('createPr'))
})

test('concurrent calls for one branch share a single creation', async () => {
  const branch = nextBranch()
  const overrides = {
    createError: undefined,
    findPr: () => null
  }
  const host = fakeHost(branch, overrides)
  host.createPr = async (args) => {
    host.calls.push(['createPr', args])
    await new Promise((resolve) => setTimeout(resolve, 30))
    return { url: 'https://github.com/EkeMinusYou/manta/pull/42' }
  }
  const [a, b] = await Promise.all([
    createPullRequest(host, ctxFor(branch), {}),
    createPullRequest(host, ctxFor(branch), {})
  ])
  assert.equal(a.ok, true)
  assert.equal(b.ok, true)
  assert.equal(a.url, b.url)
  assert.equal(names(host).filter((name) => name === 'createPr').length, 1)
})

// --- the endpoint and the launcher ------------------------------------------

test('the endpoint rejects a wrong token and answers a right one', async (t) => {
  const dir = mkdtempSync(join(realpathSync(tmpdir()), 'manta-pr-endpoint-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const endpoint = servePullRequestEndpoint(dir, async (input) =>
    ({ ok: true, echo: input }))
  // The parent Seatbelt of a workspace session denies unix-socket
  // binds (§103); on the host this runs for real.
  await new Promise((resolve) => setTimeout(resolve, 50))
  if (!existsSync(endpoint.socketPath)) {
    await endpoint.close()
    t.skip('unix socket listen unavailable in this sandbox (host rerun needed)')
    return
  }
  // The fake above does not match PullRequestResult; the endpoint's
  // contract is transport, so assert on its raw responses.
  const ask = (presented, input) => new Promise((resolve, reject) => {
    const socket = createConnection(endpoint.socketPath)
    let buffer = ''
    socket.setEncoding('utf8')
    socket.on('connect', () => socket.write(presented + '\n' + JSON.stringify({ input }) + '\n'))
    socket.on('data', (chunk) => { buffer += chunk; socket.end() })
    socket.on('end', () => resolve(JSON.parse(buffer)))
    socket.on('error', reject)
  })
  const denied = await ask('wrong-value', {})
  assert.equal(denied.ok, false)
  assert.equal(denied.code, 'permission_denied')
  const allowed = await ask(endpoint.token, { title: 'x' })
  assert.equal(allowed.ok, true)
  assert.deepEqual(allowed.echo, { title: 'x' })
  await endpoint.close()
  assert.equal(existsSync(endpoint.socketPath), false)
})

function rpcClient(child) {
  const pending = new Map()
  let buffer = ''
  child.stdout.setEncoding('utf8')
  child.stdout.on('data', (chunk) => {
    buffer += chunk
    let index
    while ((index = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, index)
      buffer = buffer.slice(index + 1)
      if (!line.trim()) continue
      const frame = JSON.parse(line)
      if (frame.id !== undefined && pending.has(frame.id)) {
        pending.get(frame.id)(frame.result)
        pending.delete(frame.id)
      }
    }
  })
  let next = 1
  return (method, params) => new Promise((resolve) => {
    const id = next++
    pending.set(id, resolve)
    child.stdin.write(JSON.stringify({ id, jsonrpc: '2.0', method, params }) + '\n')
  })
}

test('the workspace launcher lists pull_request_create only with an endpoint in policy', async (t) => {
  const dir = mkdtempSync(join(realpathSync(tmpdir()), 'manta-pr-listing-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const root = join(dir, 'root'); const base = join(dir, 'base'); const temp = join(dir, 'temp')
  for (const folder of [root, base, temp]) mkdirSync(folder, { recursive: true })
  const rootStat = statSync(root)
  const basePolicy = {
    roots: [{ path: root, dev: rootStat.dev, ino: rootStat.ino }],
    base, temp, reader: [], records: []
  }
  async function listedTools(policy) {
    const file = join(dir, 'launcher-' + Math.random().toString(36).slice(2) + '.cjs')
    writeFileSync(file, toolLauncher(policy), { mode: 0o600 })
    const child = spawn(process.execPath, [file], { stdio: ['pipe', 'pipe', 'pipe'] })
    // Sandbox-kill can be EPERM; ending stdin lets the launcher exit
    // on its own. (On the host the kill is a belt-and-braces no-op.)
    t.after(() => { try { child.stdin.end() } catch {} try { child.kill('SIGKILL') } catch {} })
    const rpc = rpcClient(child)
    await rpc('initialize', { protocolVersion: '2025-01-01' })
    const listed = await rpc('tools/list', {})
    const tool = listed.tools.find((entry) => entry.name === 'pull_request_create')
    return { names: listed.tools.map((entry) => entry.name), tool }
  }
  const without = await listedTools(basePolicy)
  assert.ok(!without.names.includes('pull_request_create'), 'no endpoint, no tool')
  const sockDir = join(dir, 'sock')
  mkdirSync(sockDir, { recursive: true })
  const endpoint = servePullRequestEndpoint(sockDir, async () => ({ ok: false, code: 'no_changes', stage: 'selection', message: 'unused' }))
  t.after(() => endpoint.close())
  const withEndpoint = await listedTools({
    ...basePolicy,
    pr: endpoint
  })
  assert.ok(withEndpoint.names.includes('pull_request_create'))
  assert.equal(withEndpoint.tool.inputSchema.properties.draft.type, 'boolean')
  assert.equal(withEndpoint.tool.inputSchema.properties.files.type, 'array')
  assert.deepEqual(withEndpoint.tool.inputSchema.required, [])
})

test('the workspace launcher forwards pull_request_create to the host endpoint', async (t) => {
  const dir = mkdtempSync(join(realpathSync(tmpdir()), 'manta-pr-launcher-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const root = join(dir, 'root'); const base = join(dir, 'base')
  const temp = join(dir, 'temp'); const sockDir = join(dir, 'sock')
  for (const folder of [root, base, temp, sockDir]) mkdirSync(folder, { recursive: true })
  const rootStat = statSync(root)
  const endpoint = servePullRequestEndpoint(sockDir, async (input) => ({
    ok: true, created: true, duplicate: false,
    url: 'https://github.com/EkeMinusYou/manta/pull/42', number: 42,
    repo: 'EkeMinusYou/manta', branch: 'manta/sample/wk-x', base: 'main', sha: HEAD,
    title: input?.title ?? '', draft: !!input?.draft, itemLinked: false
  }))
  t.after(() => endpoint.close())

  async function runLauncher(policy, callIt = true) {
    const file = join(dir, 'launcher-' + Math.random().toString(36).slice(2) + '.cjs')
    writeFileSync(file, toolLauncher(policy), { mode: 0o600 })
    const child = spawn(process.execPath, [file], { stdio: ['pipe', 'pipe', 'pipe'] })
    t.after(() => { try { child.stdin.end() } catch {} try { child.kill('SIGKILL') } catch {} })
    const rpc = rpcClient(child)
    await rpc('initialize', { protocolVersion: '2025-01-01' })
    const listed = await rpc('tools/list', {})
    const result = callIt ? await rpc('tools/call', {
      name: 'pull_request_create',
      arguments: { title: 'via launcher', draft: true, files: ['src/a.ts'] }
    }) : undefined
    return { listed: listed.tools.map((tool) => tool.name), result }
  }

  const basePolicy = {
    roots: [{ path: root, dev: rootStat.dev, ino: rootStat.ino }],
    base, temp, reader: [], records: []
  }
  // Listing needs no socket: it proves the tool appears only with an
  // endpoint in policy, even where this sandbox cannot bind one.
  const without = await runLauncher(basePolicy, false)
  assert.ok(!without.listed.includes('pull_request_create'), 'no endpoint, no tool')
  const listedOnly = await runLauncher({
    ...basePolicy,
    pr: endpoint
  }, false)
  assert.ok(listedOnly.listed.includes('pull_request_create'))

  await new Promise((resolve) => setTimeout(resolve, 50))
  if (!existsSync(endpoint.socketPath)) {
    t.skip('unix socket listen unavailable in this sandbox (host rerun needed)')
    return
  }
  const withEndpoint = await runLauncher({
    ...basePolicy,
    pr: endpoint
  })
  assert.ok(withEndpoint.listed.includes('pull_request_create'))
  const tool = withEndpoint.result?.content?.[0]?.text
  assert.equal(typeof tool, 'string', JSON.stringify(withEndpoint.result))
  const structured = JSON.parse(tool)
  assert.equal(structured.ok, true)
  assert.equal(structured.url, 'https://github.com/EkeMinusYou/manta/pull/42')
  assert.equal(structured.title, 'via launcher')
  assert.equal(structured.draft, true)
})
