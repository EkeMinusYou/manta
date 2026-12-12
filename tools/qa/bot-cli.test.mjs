// node --test tools/qa/bot-cli.test.mjs
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { delimiter, join, resolve } from 'node:path'
import test from 'node:test'
import { promisify } from 'node:util'
import { createJiti } from 'jiti'

test('manta follows the session across directories and ignores conflicting launchers', async t => {
  const home = mkdtempSync("/tmp/manta cli's-")
  const original = { ...process.env }
  t.after(() => {
    process.env = original
    rmSync(home, { recursive: true, force: true })
  })
  process.env.MANTA_HOME = home
  const electron = join(home, 'electron.cjs')
  writeFileSync(electron, 'module.exports = {}')
  const load = createJiti(import.meta.url, { fsCache: false, alias: { electron } })
  const bots = load('../../src/main/bots.ts')
  const { goEnv } = load('../../src/main/opencode-go.ts')
  const { lookAroundCommandAllowed } = load('../../src/main/look-around-policy.ts')
  bots.setCliRuntime({ execPath: process.execPath, scriptPath: resolve('cli/manta.mjs') })
  function create(folder) {
    const bot = { name: 'Bot ' + folder, id: 'id-' + folder, folder }
    const dir = join(home, 'bots', folder)
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'bot.json'), JSON.stringify(bot))
    bots.ensureCliLauncher(bot)
    return bot
  }
  const a = create('one')
  const b = create('two')
  const pointer = bots.botAgentsPointer(a)
  assert.match(pointer, /manta orchestration worker-start/)
  assert.doesNotMatch(pointer, /\.\/manta/)
  for (const command of ['manta', './manta']) {
    assert.ok(lookAroundCommandAllowed(command + ' orchestration item-list'))
    assert.ok(!lookAroundCommandAllowed(command + ' orchestration item-add --title test'))
  }

  const calls = []
  const server = createServer(socket => socket.once('data', data => {
    const { params } = JSON.parse(data)
    calls.push(params.botId)
    socket.end(JSON.stringify({ ok: true, result: { botId: params.botId } }) + '\n')
  }))
  server.listen(join(home, 'manta.sock'))
  t.after(() => server.close())
  await once(server, 'listening')
  writeFileSync(join(home, 'manta'), '#!/bin/sh\nexit 77\n', { mode: 0o755 })
  delete process.env.PATH
  const envB = bots.botCliEnv(b)
  process.env.PATH = [home, '', envB.PATH, ''].join(delimiter)
  const envA = {
    MANTA_HOME: '/wrong', MANTA_BOT_ID: b.id, MANTA_BOT: b.name,
    ...bots.botCliEnv(a)
  }
  const dirs = envA.PATH.split(delimiter)
  assert.deepEqual(readdirSync(dirs[0]), ['manta'])
  assert.ok(!dirs.includes('') && !dirs.includes(bots.botDir(a.name)))
  assert.equal(dirs[1], home)
  assert.ok(!dirs.includes(envB.PATH.split(delimiter)[0]))
  assert.equal(process.env.PATH.split(delimiter)[0], home)
  async function run(env, cwd, command = 'manta', ...extra) {
    const { stdout } = await promisify(execFile)(command,
      ['orchestration', 'worker-list', '--json', ...extra], { env, cwd })
    return JSON.parse(stdout).botId
  }
  assert.equal(await run(envA, bots.botDir(b.name)), a.id)
  assert.equal(await run(envB, home), b.id)
  assert.equal(await run(goEnv(home, envA), home), a.id)
  assert.equal(await run(envA, bots.botDir(a.name), './manta'), a.id)
  await assert.rejects(run(envA, bots.botDir(b.name), './manta'), /different bot/)
  await assert.rejects(run(envA, home, 'manta', '--bot', b.id), /different bot/)
  assert.deepEqual(calls, [a.id, b.id, a.id, a.id])
})
