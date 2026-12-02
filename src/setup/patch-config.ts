import { existsSync } from 'node:fs'
import { copyFile, readFile, writeFile } from 'node:fs/promises'
import type { ConfigKey } from './clients.js'

export interface ServerEntry {
  command: string
  args: string[]
}

export interface PatchResult {
  status: 'added' | 'updated' | 'unchanged' | 'skipped'
  message: string
}

export interface PatchOptions {
  force?: boolean
  dryRun?: boolean
}

export async function patchConfig(
  configPath: string,
  key: ConfigKey,
  entry: ServerEntry,
  options: PatchOptions = {}
): Promise<PatchResult> {
  if (!existsSync(configPath)) {
    return { status: 'skipped', message: 'config file does not exist' }
  }

  let text: string
  try {
    text = await readFile(configPath, 'utf8')
  } catch (error) {
    return { status: 'skipped', message: error instanceof Error ? error.message : String(error) }
  }

  let config: Record<string, unknown>
  try {
    const parsed: unknown = JSON.parse(text)
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return { status: 'skipped', message: 'config root is not a JSON object' }
    }
    config = parsed as Record<string, unknown>
  } catch {
    return { status: 'skipped', message: 'config is not valid JSON; edit it manually' }
  }

  const existing = config[key]
  const servers: Record<string, unknown> =
    typeof existing === 'object' && existing !== null && !Array.isArray(existing)
      ? (existing as Record<string, unknown>)
      : {}

  if (Object.prototype.hasOwnProperty.call(servers, 'aiwatch') && options.force !== true) {
    return { status: 'unchanged', message: 'aiwatch is already configured' }
  }

  const status = Object.prototype.hasOwnProperty.call(servers, 'aiwatch') ? 'updated' : 'added'
  const next = { ...config, [key]: { ...servers, aiwatch: entry } }

  if (options.dryRun === true) {
    return { status, message: 'dry run, no changes written' }
  }

  const backup = `${configPath}.bak`
  if (!existsSync(backup)) {
    await copyFile(configPath, backup)
  }

  await writeFile(configPath, `${JSON.stringify(next, null, 2)}\n`, 'utf8')
  return { status, message: `backup at ${backup}` }
}
