#!/usr/bin/env node
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const scriptDir = dirname(fileURLToPath(import.meta.url))
const root = join(scriptDir, '..')
const setupEntry = join(root, 'dist', 'setup', 'setup.js')
const cliPath = join(root, 'dist', 'cli.js')

try {
  const { runSetup } = await import(pathToFileURL(setupEntry).href)
  await runSetup({ cliPath, source: 'postinstall' })
} catch (error) {
  const missingBuild =
    error instanceof Error &&
    (error.message.includes(setupEntry) || error.message.includes('Cannot find module'))

  if (missingBuild) {
    console.error('[aiwatch] MCP auto-setup skipped: run "npm run build" then "aiwatch setup".')
  } else {
    console.error(`[aiwatch] MCP auto-setup failed: ${error instanceof Error ? error.message : String(error)}`)
  }
}
