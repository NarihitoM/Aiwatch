import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { findClients, patchConfig } from '../dist/index.js'

test('detects MCP clients from their config directories', async (t) => {
  const home = await mkdtemp(join(tmpdir(), 'aiwatch-home-'))
  t.after(() => rm(home, { recursive: true, force: true }))

  await mkdir(join(home, '.cursor'), { recursive: true })
  await writeFile(join(home, '.cursor', 'mcp.json'), '{}\n')
  await mkdir(join(home, '.config', 'Code', 'User'), { recursive: true })

  const clients = findClients({ home, cwd: home, os: 'linux' })
  const names = clients.map((client) => client.name)

  assert.ok(names.includes('Cursor'))
  assert.ok(names.includes('VS Code'))
  assert.equal(clients.find((client) => client.name === 'VS Code')?.key, 'servers')
})

test('patchConfig adds, skips duplicates and supports force with a backup', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'aiwatch-config-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const configPath = join(directory, 'mcp.json')
  await writeFile(configPath, JSON.stringify({ mcpServers: { other: {} } }, null, 2))

  const entry = { command: 'node', args: ['/aiwatch/dist/cli.js', 'serve'] }

  const added = await patchConfig(configPath, 'mcpServers', entry)
  assert.equal(added.status, 'added')
  assert.equal(existsSync(`${configPath}.bak`), true)

  const before = await readFile(configPath, 'utf8')
  const unchanged = await patchConfig(configPath, 'mcpServers', entry)
  assert.equal(unchanged.status, 'unchanged')
  assert.equal(await readFile(configPath, 'utf8'), before)

  const forced = await patchConfig(configPath, 'mcpServers', entry, { force: true })
  assert.equal(forced.status, 'updated')

  const parsed = JSON.parse(await readFile(configPath, 'utf8'))
  assert.deepEqual(parsed.mcpServers.aiwatch, entry)
})

test('patchConfig skips malformed JSON without changing it', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'aiwatch-config-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const configPath = join(directory, 'mcp.json')
  await writeFile(configPath, '{ not json ]')

  const result = await patchConfig(configPath, 'mcpServers', {
    command: 'node',
    args: ['/aiwatch/dist/cli.js', 'serve']
  })

  assert.equal(result.status, 'skipped')
  assert.equal(await readFile(configPath, 'utf8'), '{ not json ]')
})
