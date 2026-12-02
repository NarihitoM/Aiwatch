import { getBinaries, binaryVersion } from './video/ffmpeg.js'
import { findClients } from './setup/clients.js'

export function printDoctor(): void {
  const lines: string[] = []

  try {
    const binaries = getBinaries()
    lines.push(`ffmpeg: ${binaries.ffmpeg}`)
    lines.push(`ffmpeg version: ${binaryVersion(binaries.ffmpeg)}`)
    lines.push(`ffprobe: ${binaries.ffprobe}`)
    lines.push(`ffprobe version: ${binaryVersion(binaries.ffprobe)}`)
    lines.push(`binary source: ${binaries.source}`)
  } catch (error) {
    lines.push(`ffmpeg: unavailable (${error instanceof Error ? error.message : String(error)})`)
  }

  const clients = findClients()
  lines.push(
    `MCP clients detected: ${clients.length === 0 ? 'none' : clients.map((client) => client.name).join(', ')}`
  )

  console.log(lines.join('\n'))
}
