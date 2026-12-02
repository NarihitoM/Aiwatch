import { existsSync } from 'node:fs'
import { homedir, platform } from 'node:os'
import { dirname, join } from 'node:path'

export type ConfigKey = 'mcpServers' | 'servers'

export interface McpClient {
  name: string
  configPath: string
  key: ConfigKey
  project: boolean
}

interface DetectOptions {
  home?: string
  cwd?: string
  os?: NodeJS.Platform
}

export function findClients(options: DetectOptions = {}): McpClient[] {
  const home = options.home ?? homedir()
  const cwd = options.cwd ?? process.cwd()
  const os = options.os ?? platform()
  const appData = process.env.APPDATA ?? join(home, 'AppData', 'Roaming')
  const clients: McpClient[] = []

  function add(
    name: string,
    configPath: string,
    key: ConfigKey,
    project: boolean,
    detectDir?: string
  ): void {
    if (existsSync(configPath) || (detectDir !== undefined && existsSync(detectDir))) {
      clients.push({ name, configPath, key, project })
    }
  }

  const desktopConfig =
    os === 'win32'
      ? join(appData, 'Claude', 'claude_desktop_config.json')
      : os === 'darwin'
        ? join(home, 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json')
        : join(home, '.config', 'Claude', 'claude_desktop_config.json')
  add('Claude Desktop', desktopConfig, 'mcpServers', false, dirname(desktopConfig))

  const claudeCodeConfig = join(home, '.claude.json')
  add('Claude Code', claudeCodeConfig, 'mcpServers', false, join(home, '.claude'))

  add('Claude Code (project)', join(cwd, '.mcp.json'), 'mcpServers', true)

  const cursorConfig = join(home, '.cursor', 'mcp.json')
  add('Cursor', cursorConfig, 'mcpServers', false, dirname(cursorConfig))
  add('Cursor (project)', join(cwd, '.cursor', 'mcp.json'), 'mcpServers', true)

  const windsurfConfig =
    os === 'win32'
      ? join(appData, 'devin', 'mcp_config.json')
      : join(home, '.config', 'devin', 'mcp_config.json')
  add('Windsurf', windsurfConfig, 'mcpServers', false, dirname(windsurfConfig))

  const legacyWindsurf = join(home, '.codeium', 'windsurf', 'mcp_config.json')
  add('Windsurf (legacy)', legacyWindsurf, 'mcpServers', false, dirname(legacyWindsurf))

  const vscodeConfig =
    os === 'win32'
      ? join(appData, 'Code', 'User', 'mcp.json')
      : os === 'darwin'
        ? join(home, 'Library', 'Application Support', 'Code', 'User', 'mcp.json')
        : join(home, '.config', 'Code', 'User', 'mcp.json')
  add('VS Code', vscodeConfig, 'servers', false, dirname(vscodeConfig))
  add('VS Code (project)', join(cwd, '.vscode', 'mcp.json'), 'servers', true)

  const seen = new Set<string>()
  return clients.filter((client) => {
    if (seen.has(client.configPath)) {
      return false
    }
    seen.add(client.configPath)
    return true
  })
}
