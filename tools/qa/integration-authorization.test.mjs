// node --test tools/qa/integration-authorization.test.mjs
// Pure authorization decisions for local integration: no Git, no
// Electron, no fixtures on disk. Positive cases mint/consume only
// on an explicit owner integration request bound to its exact
// dispatch; every other wording falls back to the normal card.
import assert from 'node:assert/strict'
import test from 'node:test'
import { createJiti } from 'jiti'

const { isExplicitIntegrationRequest, shouldMintLineageApproval, canConsumeLineageApproval, integrationSpecSha } =
  createJiti(import.meta.url)('../../src/main/integration-authorization.ts')

test('explicit owner integration requests in any wording qualify', () => {
  for (const text of [
    'mainに統合して',
    'ローカルmainに統合しておいて',
    'ローカル main に統合して',
    '先ほどの修正をmainに統合して',
    '先ほどの修正をローカルの main に統合しておいてください',
    'その成果をmainに入れて',
    '終わった成果をmainへ反映して',
    '統合しておいて',
    'mainに統合して、ついでにテストもお願い',
    'integrate that into main',
    'merge this into local main'
  ]) assert.equal(isExplicitIntegrationRequest(text), true, text)
})

test('unrelated, implementation-only and worker-relayed wordings never qualify', () => {
  for (const text of [
    '',
    '   ',
    'ありがとう',
    '進捗はどうなってる？',
    '修正してコミットして',
    'バグを直してテストして',
    'ワーカーの言う通りにして',
    'main統合について教えて',
    '統合の準備をして',
    'mainに統合する件を確認して'
  ]) assert.equal(isExplicitIntegrationRequest(text), false, text)
})

test('questions, negations, quotations and conditionals never qualify', () => {
  for (const text of [
    'mainに統合して？',
    '統合してもいいですか',
    'mainに統合しないで',
    'まだ統合しないでください',
    '統合はしないこと',
    '「mainに統合して」',
    '> mainに統合して',
    '終わったら統合して',
    '統合する予定でお願い'
  ]) assert.equal(isExplicitIntegrationRequest(text), false, text)
})

test('minting requires explicit wording bound to a live or completed dispatch', () => {
  const explicit = { ownerText: '先ほどの修正をmainに入れて', hasDispatch: true, dispatchLiveOrCompleted: true }
  assert.equal(shouldMintLineageApproval(explicit), true)
  assert.equal(shouldMintLineageApproval({ ...explicit, ownerText: 'ありがとう' }), false)
  assert.equal(shouldMintLineageApproval({ ...explicit, ownerText: undefined }), false)
  assert.equal(shouldMintLineageApproval({ ...explicit, hasDispatch: false }), false)
  assert.equal(shouldMintLineageApproval({ ...explicit, dispatchLiveOrCompleted: false }), false)
})

test('consuming requires every lineage fact to match exactly', () => {
  const claim = {
    approvalExpiresAt: 2000, now: 1000, approvalTurnId: 'turn-1', delegationTurnId: 'turn-1',
    bindingMatches: true, dispatchWorkerMatches: true, specShaMatches: true,
    completedTaskMatches: true, targetMatches: true, hostCommitMatches: true,
    inspectedTargetMatches: true, inspectedExpiresAt: 2000
  }
  assert.equal(canConsumeLineageApproval(claim), true)
  for (const patch of [
    { approvalExpiresAt: 1000 }, { delegationTurnId: 'turn-2' }, { delegationTurnId: undefined },
    { approvalTurnId: undefined }, { bindingMatches: false }, { dispatchWorkerMatches: false },
    { specShaMatches: false }, { completedTaskMatches: false }, { targetMatches: false },
    { hostCommitMatches: false }, { inspectedTargetMatches: false }, { inspectedExpiresAt: 999 }
  ]) assert.equal(canConsumeLineageApproval({ ...claim, ...patch }), false, JSON.stringify(patch))
})

test('only the exact integration command body names a SHA', () => {
  const sha = 'a'.repeat(40)
  assert.equal(integrationSpecSha('/integrate-local main ' + sha), sha)
  assert.equal(integrationSpecSha('/integrate-local main ' + sha + ' approved:x'), undefined)
  assert.equal(integrationSpecSha('/integrate-local other ' + sha), undefined)
  assert.equal(integrationSpecSha('/integrate-local main ' + sha.slice(0, 39)), undefined)
  assert.equal(integrationSpecSha('main ' + sha), undefined)
})
