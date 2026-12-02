import { copyFile, mkdir, stat, writeFile, unlink } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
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
      options.filter === undefined &&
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
      if (options.filter !== undefined && options.filter.trim() !== '') {
        args.push('-vf', options.filter)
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

export async function concatVideos(
  sources: string[],
  options: { outputPath?: string; overwrite?: boolean },
  binaries: Binaries
): Promise<SavedVideo> {
  if (sources.length < 1) {
    throw new Error('concat requires at least one source')
  }
  const listPath = join(tmpdir(), 'aiwatch', `concat-${randomUUID()}.txt`)
  const lines = sources.map((source) => `file '${resolve(source)}'`).join('\n')
  await writeFile(listPath, `${lines}\n`)
  const output = resolve(options.outputPath ?? join(tmpdir(), 'aiwatch', `${randomUUID()}.mp4`))
  if (extname(output).toLowerCase() !== '.mp4') {
    await unlink(listPath)
    throw new Error('outputPath must end in .mp4')
  }
  if (existsSync(output) && options.overwrite !== true) {
    await unlink(listPath)
    throw new Error(`Output file already exists: ${output}. Set overwrite to true to replace it.`)
  }
  await mkdir(dirname(output), { recursive: true })
  const args = ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', listPath, '-c', 'copy', output]
  await runBinary(binaries.ffmpeg, args, { timeoutMs: 600000 })
  await unlink(listPath)
  const outputInfo = await probeVideo(output, binaries)
  const outputStats = await stat(output)
  return { path: output, sizeBytes: outputStats.size, duration: outputInfo.duration, videoCodec: outputInfo.videoCodec, audioCodec: outputInfo.audioCodec, copied: true }
}

export async function extractAudio(
  source: string,
  options: { outputPath?: string; overwrite?: boolean; format?: string },
  binaries: Binaries
): Promise<SavedVideo> {
  const format = options.format ?? 'mp3'
  const output = resolve(options.outputPath ?? join(tmpdir(), 'aiwatch', `audio-${randomUUID()}.${format}`))
  if (extname(output).toLowerCase() !== `.${format}`) {
    throw new Error(`outputPath must end in .${format}`)
  }
  if (existsSync(output) && options.overwrite !== true) {
    throw new Error(`Output file already exists: ${output}. Set overwrite to true to replace it.`)
  }
  await mkdir(dirname(output), { recursive: true })
  const audioCodec = format === 'wav' ? 'pcm_s16le' : 'libmp3lame'
  const args = ['-hide_banner', '-loglevel', 'error', '-y', '-i', source, '-vn', '-c:a', audioCodec, output]
  await runBinary(binaries.ffmpeg, args, { timeoutMs: 600000 })
  const outputStats = await stat(output)
  const outputInfo = await probeVideo(output, binaries)
  return { path: output, sizeBytes: outputStats.size, duration: outputInfo.duration, videoCodec: outputInfo.videoCodec, audioCodec: outputInfo.audioCodec, copied: true }
}

export async function burnSubtitles(
  source: string,
  subtitlePath: string,
  options: { outputPath?: string; overwrite?: boolean },
  binaries: Binaries
): Promise<SavedVideo> {
  const output = resolve(options.outputPath ?? join(tmpdir(), 'aiwatch', `${randomUUID()}.mp4`))
  if (extname(output).toLowerCase() !== '.mp4') {
    throw new Error('outputPath must end in .mp4')
  }
  if (existsSync(output) && options.overwrite !== true) {
    throw new Error(`Output file already exists: ${output}. Set overwrite to true to replace it.`)
  }
  await mkdir(dirname(output), { recursive: true })
  const args = ['-hide_banner', '-loglevel', 'error', '-y', '-i', source, '-vf', `subtitles=${subtitlePath}`, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-c:a', 'aac', '-movflags', '+faststart', output]
  await runBinary(binaries.ffmpeg, args, { timeoutMs: 600000 })
  const outputInfo = await probeVideo(output, binaries)
  const outputStats = await stat(output)
  return { path: output, sizeBytes: outputStats.size, duration: outputInfo.duration, videoCodec: outputInfo.videoCodec, audioCodec: outputInfo.audioCodec, copied: false }
}
