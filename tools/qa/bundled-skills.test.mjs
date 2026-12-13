// Set MANTA_TEST_RESOURCES to a built Contents/Resources to exercise that distribution.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  cpSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync,
  readdirSync, rmSync, statSync, symlinkSync, writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { after, test } from 'node:test'
import { createJiti } from 'jiti'

const home = mkdtempSync(join(tmpdir(), 'manta guide-'))
after(() => rmSync(home, { recursive: true, force: true }))
process.env.HOME = process.env.MANTA_HOME = home
const load = createJiti(import.meta.url, { fsCache: false })
const bots = load('../../src/main/bots.ts')
const skills = load('../../src/main/skills.ts')
const { botInstructions } = load('../../src/main/sessions.ts')
const { workerBriefText } = load('../../src/main/workers.ts')
const cli = resolve(process.env.MANTA_TEST_RESOURCES ?? '.', 'cli')
const script = join(cli, 'manta.mjs')
const runtime = scriptPath => bots.setCliRuntime({ execPath: process.execPath, scriptPath })
const run = (...args) => execFileSync(process.execPath, [script, 'skills', ...args], {
  cwd: home, encoding: 'utf8', stdio: 'pipe'
}).trim()
const read = file => readFileSync(file, 'utf8')
const write = (file, text) => {
  mkdirSync(join(file, '..'), { recursive: true })
  writeFileSync(file, text)
}
const id = 'manta-cli'
function fixture(name, agent = 'codex') {
  runtime(script)
  const bot = { name, id: name, folder: name, account: name, agent, workers: [], disabledSkills: [] }
  const dir = join(home, 'bots', name)
  write(join(dir, 'bot.json'), JSON.stringify(bot))
  const root = join(dir, agent === 'claude-code' ? '.claude' : '.agents', 'skills')
  return { bot, dir, root, file: join(root, id, 'SKILL.md'), refresh: () => bots.ensureCliLauncher(bot) }
}

test('offline CLI lists the shipped topics and loads only requested references', () => {
  const { topics } = JSON.parse(run('list', '--json'))
  assert.deepEqual(topics.map(t => t.name), ['manta-cli', 'manta-orchestration'])
  for (const { name, description } of topics) {
    const dir = join(cli, 'skills', name)
    assert.ok(read(join(dir, 'SKILL.md')).includes(description))
    assert.equal(run('get', name), read(join(dir, 'GUIDE.md')).trim())
    const { references } = JSON.parse(run('get', name, '--references', '--json'))
    const full = run('get', name, '--full')
    for (const ref of references) {
      const key = 'references/' + ref + '.md'
      const body = read(join(dir, key)).trim()
      assert.equal(run('get', name, '--reference', key), body)
      assert.equal(JSON.parse(run('get', name, '--reference', ref, '--json')).markdown, body)
      assert.ok(full.includes(body))
      assert.ok(!run('get', name).includes(body))
    }
  }
  for (const args of [['../manta-cli'], [id, '--reference', '../../manta'], [id, '--reference'],
    [id, '--references', '--full'], [id, '--reference', 'bots', '--full'], [id, '--bad']]) {
    assert.throws(() => run('get', ...args))
  }
})

test('first launch and re-launch install only short stubs in bot homes and respect disable', () => {
  for (const agent of ['codex', 'claude-code', 'antigravity']) {
    const { bot, dir, root, file, refresh } = fixture(agent, agent)
    refresh()
    assert.deepEqual(readdirSync(join(root, id)), ['SKILL.md'])
    assert.equal(read(file), read(join(cli, 'skills', id, 'SKILL.md')))
    assert.equal(skills.listSkills(bot).find(s => s.name === id).invoke, (agent === 'codex' ? '$' : '/') + id)
    const ino = statSync(file).ino
    refresh()
    assert.equal(statSync(file).ino, ino)
    assert.ok(!existsSync(join(home, 'accounts', agent, bot.account)))
    assert.equal(execFileSync(join(dir, 'manta'), ['skills', 'get', id], {
      cwd: home, encoding: 'utf8'
    }).trim(), run('get', id))
    skills.setBotSkillEnabled(bot, id, false)
    refresh()
    assert.ok(!existsSync(file))
    assert.ok(!skills.listSkills(bot).some(s => s.name === id))
    assert.ok(!bots.hasBotGuide(bot))
    skills.setBotSkillEnabled(bot, id, true)
    assert.ok(bots.hasBotGuide(bot))
  }
})

test('updates only known, pristine releases and leaves user changes untouched', () => {
  const { root, file, refresh } = fixture('upgrade')
  refresh()
  const original = read(file)
  const next = join(home, 'next', 'cli')
  cpSync(cli, next, { recursive: true })
  runtime(join(next, 'manta.mjs'))
  const release = text => {
    const index = join(next, 'skills', 'released-digests.json')
    const data = JSON.parse(read(index))
    data[id].push(createHash('sha256').update(text).digest('hex'))
    write(index, JSON.stringify(data))
    write(join(next, 'skills', id, 'SKILL.md'), text)
    refresh()
  }
  const newer = original + '\nUpdated guide\n'
  release(newer)
  assert.equal(read(file), newer)
  write(join(root, id, 'notes.md'), 'owner data')
  release(newer + 'revision\n')
  assert.equal(read(file), newer)
  assert.equal(read(join(root, id, 'notes.md')), 'owner data')
  const edited = fixture('edited')
  edited.refresh()
  write(edited.file, original + 'my edit')
  runtime(join(next, 'manta.mjs'))
  edited.refresh()
  assert.equal(read(edited.file), original + 'my edit')
})

test('foreign names, linked paths, empty folders and account skills are preserved', () => {
  const external = join(home, 'outside')
  mkdirSync(external)
  const target = join(external, 'owner')
  write(target, 'private')
  for (const kind of ['file', 'symlink', 'parent', 'hardlink', 'empty', 'alias', 'account', 'disabled']) {
    const { root, bot, file, refresh } = fixture(kind)
    if (kind === 'parent') symlinkSync(external, join(root, '..'))
    if (kind === 'empty' || kind === 'symlink' || kind === 'hardlink') mkdirSync(join(root, id), { recursive: true })
    if (kind === 'file') write(file, 'user skill')
    if (kind === 'symlink') symlinkSync(target, file)
    if (kind === 'hardlink') linkSync(target, file)
    if (kind === 'disabled') bot.disabledSkills = [id]
    if (kind === 'alias') write(join(root, 'custom', 'SKILL.md'), '---\nname: manta-cli\n---\n')
    if (kind === 'account') write(join(home, 'accounts', 'codex', bot.account, 'skills', id, 'SKILL.md'), 'owner')
    refresh()
    if (kind === 'file') assert.equal(read(file), 'user skill')
    else if (kind === 'symlink' || kind === 'hardlink') assert.equal(read(file), 'private')
    else assert.ok(!existsSync(file), kind)
  }
  assert.deepEqual(readdirSync(external), ['owner'])
  assert.equal(read(target), 'private')
})

test('guides supplement role instructions and missing or unsupported skills retain examples', () => {
  const { bot, refresh } = fixture('prompt')
  refresh()
  const compact = botInstructions(bot)
  assert.match(compact, /manta skills get manta-cli --reference automations/)
  assert.doesNotMatch(compact, /--once-at/)
  const worker = workerBriefText(bot, { id: 'wk', workerName: 'default' },
    { effectivePlacement: 'worktree', workdir: '/fixture' }, 'a task')
  assert.match(worker, /manta skills get manta-orchestration --reference follow-up/)
  assert.match(worker, /never force-push/)
  assert.match(worker, /exactly one commit path per task/)
  assert.match(worker, /Do not end this turn with only an announcement/)
  assert.match(worker, /Keep working in this same turn until the task is done/)
  assert.doesNotMatch(compact, /Do not end this turn with only an announcement/)
  assert.match(run('get', 'manta-orchestration'),
    /do not end with only an announcement that you are starting/)
  assert.match(worker, /Do not poll for a receipt/)
  assert.doesNotMatch(worker, /--reference bots|--reference automations/)
  const go = fixture('go', 'opencode-go')
  go.refresh()
  assert.deepEqual(skills.listSkills(go.bot), [])
  assert.ok(!existsSync(go.root))
  runtime(join(home, 'absent', 'manta.mjs'))
  bots.refreshBotSkills(bot)
  for (const b of [bot, go.bot]) {
    const text = botInstructions(b)
    assert.match(text, /--once-at/)
    for (const prompt of [compact, text]) {
      assert.match(prompt, /owner requests local integration/)
      assert.doesNotMatch(prompt, /Never run Git in the project/)
      assert.match(prompt, /Git or GitHub operations in your bound project yourself when your owner asks/)
      assert.match(prompt, /never force-push/)
      assert.match(prompt, /Do not sleep or poll/)
      assert.match(prompt, /Leave owner-only prompts to the owner/)
    }
  }
})
