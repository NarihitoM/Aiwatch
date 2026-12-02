#!/usr/bin/env node
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { startServer } from './server/mcp-server.js'
import { runSetup } from './setup/setup.js'
import { printDoctor } from './doctor.js'

const cliPath = fileURLToPath(import.meta.url)
const [command = 'help', ...args] = process.argv.slice(2)

switch (command) {
  case 'serve':
    await startServer()
    break
  case 'setup':
    await runSetup({
      cliPath,
      source: 'cli',
      force: args.includes('--force'),
      dryRun: args.includes('--dry-run')
    })
    break
  case 'doctor':
    printDoctor()
    break
  case 'help':
    console.log(
      [
        'aiwatch <command>',
        '',
        '  serve            Start the MCP server over stdio',
        '  setup            Register aiwatch with detected MCP clients',
        '  doctor           Show ffmpeg paths, versions and detected clients',
        '  help             Show this message',
        '',
        'Options for setup: --dry-run, --force'
      ].join('\n')
    )
    break
  default:
    console.error(`Unknown command: ${command}`)
    process.exitCode = 1
}
