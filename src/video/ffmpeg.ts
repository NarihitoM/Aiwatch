import { spawn, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { createRequire } from 'node:module'
import type { Binaries } from '../types.js'

const PLATFORM_PACKAGES: Record<string, string> = {
  'win32-x64': 'aiwatch-ffmpeg-win32-x64',
  'darwin-x64': 'aiwatch-ffmpeg-darwin-x64',
  'darwin-arm64': 'aiwatch-ffmpeg-darwin-arm64',
  'linux-x64': 'aiwatch-ffmpeg-linux-x64',
  'linux-arm64': 'aiwatch-ffmpeg-linux-arm64'
}

interface RunOptions {
  timeoutMs?: number
}

function onPath(name: string): string | null {
  const result = spawnSync(name, ['-version'], {
    stdio: 'ignore',
    windowsHide: true,
    timeout: 5000
  })
  return result.status === 0 ? name : null
}

function fromPlatformPackage(): Binaries | null {
  const key = `${process.platform}-${process.arch}`
  const packageName = PLATFORM_PACKAGES[key]

  if (packageName === undefined) {
    return null
  }

  try {
    const require = createRequire(import.meta.url)
    const root = dirname(require.resolve(`${packageName}/package.json`))
    const suffix = process.platform === 'win32' ? '.exe' : ''
    const ffmpeg = join(root, `ffmpeg${suffix}`)
    const ffprobe = join(root, `ffprobe${suffix}`)

    if (existsSync(ffmpeg) && existsSync(ffprobe)) {
      return { ffmpeg, ffprobe, source: packageName }
    }
  } catch {
    return null
  }

  return null
}

export function getBinaries(): Binaries {
  const bundled = fromPlatformPackage()
  if (bundled !== null) {
    return bundled
  }

  const ffmpeg = onPath('ffmpeg')
  const ffprobe = onPath('ffprobe')

  if (ffmpeg !== null && ffprobe !== null) {
    return { ffmpeg, ffprobe, source: 'system' }
  }

  throw new Error(
    `No ffmpeg binary available for ${process.platform}-${process.arch}. Install aiwatch-mcp-by-narihito with optional dependencies enabled, or put ffmpeg and ffprobe on PATH.`
  )
}

export function binaryVersion(binary: string): string {
  const result = spawnSync(binary, ['-version'], {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 10000
  })

  if (result.error !== undefined || result.status !== 0) {
    return 'unknown'
  }

  return (result.stdout ?? '').split('\n')[0]?.trim() ?? 'unknown'
}

export function runBinary(binary: string, args: string[], options: RunOptions = {}): Promise<Buffer> {
  return new Promise<Buffer>((resolve, reject) => {
    const child = spawn(binary, args, {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe']
    })

    const stdout: Buffer[] = []
    const stderr: Buffer[] = []
    const timer = setTimeout(() => child.kill('SIGKILL'), options.timeoutMs ?? 120000)

    child.stdout.on('data', (chunk: Buffer) => stdout.push(chunk))
    child.stderr.on('data', (chunk: Buffer) => stderr.push(chunk))
    child.on('error', (error) => {
      clearTimeout(timer)
      reject(error)
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      if (code !== 0) {
        const detail = Buffer.concat(stderr).toString('utf8').slice(-2000).trim()
        reject(new Error(`${binary} exited with code ${code}${detail === '' ? '' : `: ${detail}`}`))
        return
      }
      resolve(Buffer.concat(stdout))
    })
  })
}
