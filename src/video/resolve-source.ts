import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createWriteStream } from 'node:fs'
import { mkdir, stat, unlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { extname, join, resolve } from 'node:path'
import { finished } from 'node:stream/promises'

export interface ResolvedSource {
  path: string
  cleanup: () => Promise<void>
  isRemote: boolean
}

const DOWNLOAD_TIMEOUT_MS = 60000

function toUrl(input: string): URL | null {
  if (!/^https?:\/\//i.test(input)) {
    return null
  }
  return new URL(input)
}

async function download(url: URL, maxSizeBytes: number): Promise<ResolvedSource> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), DOWNLOAD_TIMEOUT_MS)

  try {
    const response = await fetch(url, {
      signal: controller.signal,
      redirect: 'follow',
      headers: { 'user-agent': 'aiwatch/0.1' }
    })

    if (!response.ok) {
      throw new Error(`Could not download video: HTTP ${response.status} from ${url.href}`)
    }

    const declaredSize = Number(response.headers.get('content-length') ?? '0')
    if (Number.isFinite(declaredSize) && declaredSize > maxSizeBytes) {
      throw new Error(`Video is larger than the ${Math.floor(maxSizeBytes / 1024 / 1024)} MB limit`)
    }

    if (response.body === null) {
      throw new Error(`Download returned an empty body: ${url.href}`)
    }

    const extension = extname(url.pathname).toLowerCase()
    const safeExtension = /^\.[a-z0-9]{1,5}$/.test(extension) ? extension : '.mp4'
    const directory = join(tmpdir(), 'aiwatch')
    await mkdir(directory, { recursive: true })
    const path = join(directory, `${randomUUID()}${safeExtension}`)
    const writer = createWriteStream(path, { flags: 'wx' })
    let bytes = 0

    try {
      for await (const chunk of response.body) {
        const part = Buffer.from(chunk)
        bytes += part.length
        if (bytes > maxSizeBytes) {
          throw new Error(`Video is larger than the ${Math.floor(maxSizeBytes / 1024 / 1024)} MB limit`)
        }
        if (!writer.write(part)) {
          await once(writer, 'drain')
        }
      }
      writer.end()
      await finished(writer)
    } catch (error) {
      writer.destroy()
      await unlink(path).catch(() => undefined)
      throw error
    }

    return {
      path,
      cleanup: async () => {
        await unlink(path).catch(() => undefined)
      },
      isRemote: true
    }
  } finally {
    clearTimeout(timer)
  }
}

export async function resolveSource(input: string, maxSizeMB = 200): Promise<ResolvedSource> {
  const url = toUrl(input)

  if (url !== null) {
    return download(url, Math.max(1, maxSizeMB) * 1024 * 1024)
  }

  const isWindowsPath = /^[a-z]:[\\/]/i.test(input)
  if (!isWindowsPath && /^[a-z][a-z0-9+.-]*:/i.test(input)) {
    throw new Error('Unsupported source: only local paths and http(s) URLs are allowed')
  }

  const path = resolve(input)
  const info = await stat(path).catch(() => {
    throw new Error(`Video file not found: ${path}`)
  })

  if (!info.isFile()) {
    throw new Error(`Not a video file: ${path}`)
  }

  return {
    path,
    cleanup: async () => undefined,
    isRemote: false
  }
}
