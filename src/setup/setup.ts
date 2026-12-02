import { findClients } from './clients.js'
import { patchConfig, type ServerEntry } from './patch-config.js'

export interface SetupOptions {
  cliPath: string
  source?: 'postinstall' | 'cli'
  force?: boolean
  dryRun?: boolean
  log?: (message: string) => void
}

export async function runSetup(options: SetupOptions): Promise<void> {
  const log = options.log ?? ((message: string) => console.error(message))

  if (process.env.AIWATCH_SKIP_SETUP === '1' || process.env.CI === '1' || process.env.CI === 'true') {
    log('[aiwatch] MCP auto-setup skipped by environment')
    return
  }

  const clients = findClients()
  if (clients.length === 0) {
    log('[aiwatch] No MCP client configuration detected; run "aiwatch setup" later')
    return
  }

  const entry: ServerEntry = {
    command: process.execPath,
    args: [options.cliPath, 'serve']
  }

  for (const client of clients) {
    const result = await patchConfig(client.configPath, client.key, entry, {
      force: options.force,
      dryRun: options.dryRun
    })
    log(`[aiwatch] ${client.name}: ${result.status} (${result.message}) -> ${client.configPath}`)
  }
}
