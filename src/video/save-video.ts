import { copyFile } from 'node:fs/promises'
import { stat } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { dirname, extname, join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { probeVideo } from './probe.js'
import { resolveSource } from './resolve-source.js'
import { runBinary } from './ffmpeg.js'
import type { Binaries, SaveOptions, SavedVideo } from '../types.js'

export async function saveVideo(
  source: string,
  options: SaveOptions,
  binaries: Binaries
): Promise<SavedVideo> {
  const isHls = /^https?:\/\//i.test(source) && new URL(source).pathname.toLowerCase().endsWith('.m3u8')
  const resolved = isHls ? null : await resolveSource(source, options.maxSizeMB ?? 200)

  try {
    const input = resolved?.path ?? source
    const output = resolve(
      options.outputPath ?? join(tmpdir(), 'aiwatch', `${randomUUID()}.mp4`)
    )

    if (extname(output).toLowerCase() !== '.mp4') {
      throw new Error('outputPath must end in .mp4')
    }
    if (existsSync(output) && options.overwrite !== true) {
      throw new Error(`Output file already exists: ${output}. Set overwrite to true to replace it.`)
    }

    await mkdir(dirname(output), { recursive: true })
    const inputInfo = await probeVideo(input, binaries)
    const copied =
      options.start === undefined &&
      options.duration === undefined &&
      inputInfo.format.includes('mp4') &&
      inputInfo.videoCodec === 'h264' &&
      (inputInfo.audioCodec === null || inputInfo.audioCodec === 'aac')

    if (copied) {
      await copyFile(input, output)
    } else {
      const args = ['-hide_banner', '-loglevel', 'error', '-y']
      if (isHls) {
        args.push('-protocol_whitelist', 'file,http,https,tcp,tls,crypto')
      }
      if (options.start !== undefined) {
        args.push('-ss', String(options.start))
      }
      args.push('-i', input)
      if (options.duration !== undefined) {
        args.push('-t', String(options.duration))
      }
      args.push(
        '-map',
        '0:v:0',
        '-map',
        '0:a?',
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-crf',
        '23',
        '-c:a',
        'aac',
        '-movflags',
        '+faststart',
        output
      )
      await runBinary(binaries.ffmpeg, args, { timeoutMs: 600000 })
    }

    const outputInfo = await probeVideo(output, binaries)
    const outputStats = await stat(output)

    return {
      path: output,
      sizeBytes: outputStats.size,
      duration: outputInfo.duration,
      videoCodec: outputInfo.videoCodec,
      audioCodec: outputInfo.audioCodec,
      copied
    }
  } finally {
    await resolved?.cleanup()
  }
}
