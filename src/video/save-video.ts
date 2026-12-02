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

export async function imageToVideo(
  imagePath: string,
  options: { outputPath?: string; overwrite?: boolean; duration?: number; width?: number; height?: number; audioPath?: string },
  binaries: Binaries
): Promise<SavedVideo> {
  const output = resolve(options.outputPath ?? join(tmpdir(), 'aiwatch', `img-${randomUUID()}.mp4`))
  if (extname(output).toLowerCase() !== '.mp4') {
    throw new Error('outputPath must end in .mp4')
  }
  if (existsSync(output) && options.overwrite !== true) {
    throw new Error(`Output file already exists: ${output}. Set overwrite to true to replace it.`)
  }
  await mkdir(dirname(output), { recursive: true })
  const dur = options.duration ?? 5
  const w = options.width ?? 1280
  const h = options.height ?? 720
  const args = ['-hide_banner', '-loglevel', 'error', '-y', '-loop', '1', '-i', resolve(imagePath)]
  if (options.audioPath !== undefined) {
    args.push('-i', resolve(options.audioPath))
  }
  args.push('-vf', `scale=${w}:${h}:force_original_aspect_ratio=decrease,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2,format=yuv420p`, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-t', String(dur))
  if (options.audioPath !== undefined) {
    args.push('-c:a', 'aac', '-shortest')
  }
  args.push('-movflags', '+faststart', output)
  await runBinary(binaries.ffmpeg, args, { timeoutMs: 600000 })
  const outputInfo = await probeVideo(output, binaries)
  const outputStats = await stat(output)
  return { path: output, sizeBytes: outputStats.size, duration: outputInfo.duration, videoCodec: outputInfo.videoCodec, audioCodec: outputInfo.audioCodec, copied: false }
}

export async function addTextOverlay(
  source: string,
  options: { outputPath?: string; overwrite?: boolean; text: string; x?: string; y?: string; fontsize?: number; fontcolor?: string; fontPath?: string; start?: number; end?: number },
  binaries: Binaries
): Promise<SavedVideo> {
  const output = resolve(options.outputPath ?? join(tmpdir(), 'aiwatch', `text-${randomUUID()}.mp4`))
  if (extname(output).toLowerCase() !== '.mp4') {
    throw new Error('outputPath must end in .mp4')
  }
  if (existsSync(output) && options.overwrite !== true) {
    throw new Error(`Output file already exists: ${output}. Set overwrite to true to replace it.`)
  }
  await mkdir(dirname(output), { recursive: true })
  const fontPath = (options.fontPath ?? 'C:/Windows/Fonts/arial.ttf').replace(/\\/g, '/').replace(/:/g, '\\:')
  const text = options.text.replace(/'/g, "\\'").replace(/:/g, '\\:')
  const x = options.x ?? '(w-text_w)/2'
  const y = options.y ?? '(h-text_h)/2'
  const fontsize = options.fontsize ?? 36
  const fontcolor = options.fontcolor ?? 'white'
  let draw = `drawtext=fontfile='${fontPath}':text='${text}':fontsize=${fontsize}:fontcolor=${fontcolor}:x=${x}:y=${y}`
  if (options.start !== undefined || options.end !== undefined) {
    const st = options.start ?? 0
    const en = options.end ?? 999999
    draw += `:enable='between(t,${st},${en})'`
  }
  const args = ['-hide_banner', '-loglevel', 'error', '-y', '-i', resolve(source), '-vf', draw, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-c:a', 'aac', '-movflags', '+faststart', output]
  await runBinary(binaries.ffmpeg, args, { timeoutMs: 600000 })
  const outputInfo = await probeVideo(output, binaries)
  const outputStats = await stat(output)
  return { path: output, sizeBytes: outputStats.size, duration: outputInfo.duration, videoCodec: outputInfo.videoCodec, audioCodec: outputInfo.audioCodec, copied: false }
}

export async function overlayImage(
  source: string,
  imagePath: string,
  options: { outputPath?: string; overwrite?: boolean; x?: string; y?: string; start?: number; end?: number },
  binaries: Binaries
): Promise<SavedVideo> {
  const output = resolve(options.outputPath ?? join(tmpdir(), 'aiwatch', `overlay-${randomUUID()}.mp4`))
  if (extname(output).toLowerCase() !== '.mp4') {
    throw new Error('outputPath must end in .mp4')
  }
  if (existsSync(output) && options.overwrite !== true) {
    throw new Error(`Output file already exists: ${output}. Set overwrite to true to replace it.`)
  }
  await mkdir(dirname(output), { recursive: true })
  const x = options.x ?? '0'
  const y = options.y ?? '0'
  let overlay = `overlay=${x}:${y}`
  if (options.start !== undefined || options.end !== undefined) {
    const st = options.start ?? 0
    const en = options.end ?? 999999
    overlay += `:enable='between(t,${st},${en})'`
  }
  const args = ['-hide_banner', '-loglevel', 'error', '-y', '-i', resolve(source), '-i', resolve(imagePath), '-filter_complex', overlay, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-c:a', 'aac', '-movflags', '+faststart', output]
  await runBinary(binaries.ffmpeg, args, { timeoutMs: 600000 })
  const outputInfo = await probeVideo(output, binaries)
  const outputStats = await stat(output)
  return { path: output, sizeBytes: outputStats.size, duration: outputInfo.duration, videoCodec: outputInfo.videoCodec, audioCodec: outputInfo.audioCodec, copied: false }
}

export async function fadeVideo(
  source: string,
  options: { outputPath?: string; overwrite?: boolean; fadeIn?: number; fadeOut?: number },
  binaries: Binaries
): Promise<SavedVideo> {
  const output = resolve(options.outputPath ?? join(tmpdir(), 'aiwatch', `fade-${randomUUID()}.mp4`))
  if (extname(output).toLowerCase() !== '.mp4') throw new Error('outputPath must end in .mp4')
  if (existsSync(output) && options.overwrite !== true) throw new Error(`Output file already exists: ${output}. Set overwrite to true to replace it.`)
  await mkdir(dirname(output), { recursive: true })
  const info = await probeVideo(resolve(source), binaries)
  const fadeIn = options.fadeIn ?? 0
  const fadeOut = options.fadeOut ?? 0
  const filters: string[] = []
  const afilters: string[] = []
  if (fadeIn > 0) { filters.push(`fade=t=in:st=0:d=${fadeIn}`); afilters.push(`afade=t=in:st=0:d=${fadeIn}`) }
  if (fadeOut > 0) { const st = Math.max(0, info.duration - fadeOut); filters.push(`fade=t=out:st=${st}:d=${fadeOut}`); afilters.push(`afade=t=out:st=${st}:d=${fadeOut}`) }
  const args = ['-hide_banner', '-loglevel', 'error', '-y', '-i', resolve(source)]
  if (filters.length > 0) args.push('-vf', filters.join(','))
  if (afilters.length > 0 && info.audioCodec) args.push('-af', afilters.join(','))
  args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-c:a', 'aac', '-movflags', '+faststart', output)
  await runBinary(binaries.ffmpeg, args, { timeoutMs: 600000 })
  const outInfo = await probeVideo(output, binaries)
  const outStats = await stat(output)
  return { path: output, sizeBytes: outStats.size, duration: outInfo.duration, videoCodec: outInfo.videoCodec, audioCodec: outInfo.audioCodec, copied: false }
}

export async function changeSpeed(
  source: string,
  options: { outputPath?: string; overwrite?: boolean; speed: number },
  binaries: Binaries
): Promise<SavedVideo> {
  const output = resolve(options.outputPath ?? join(tmpdir(), 'aiwatch', `speed-${randomUUID()}.mp4`))
  if (extname(output).toLowerCase() !== '.mp4') throw new Error('outputPath must end in .mp4')
  if (existsSync(output) && options.overwrite !== true) throw new Error(`Output file already exists: ${output}. Set overwrite to true to replace it.`)
  await mkdir(dirname(output), { recursive: true })
  const speed = Math.max(0.25, Math.min(4, options.speed))
  let atempo = speed
  const atempoFilters: string[] = []
  while (atempo > 2) { atempoFilters.push('atempo=2.0'); atempo /= 2 }
  while (atempo < 0.5) { atempoFilters.push('atempo=0.5'); atempo /= 0.5 }
  atempoFilters.push(`atempo=${atempo}`)
  const args = ['-hide_banner', '-loglevel', 'error', '-y', '-i', resolve(source), '-filter_complex', `[0:v]setpts=PTS/${speed}[v];[0:a]${atempoFilters.join(',')}[a]`, '-map', '[v]', '-map', '[a]', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-c:a', 'aac', '-movflags', '+faststart', output]
  await runBinary(binaries.ffmpeg, args, { timeoutMs: 600000 })
  const outInfo = await probeVideo(output, binaries)
  const outStats = await stat(output)
  return { path: output, sizeBytes: outStats.size, duration: outInfo.duration, videoCodec: outInfo.videoCodec, audioCodec: outInfo.audioCodec, copied: false }
}

export async function adjustVideo(
  source: string,
  options: { outputPath?: string; overwrite?: boolean; brightness?: number; contrast?: number; saturation?: number; gamma?: number },
  binaries: Binaries
): Promise<SavedVideo> {
  const output = resolve(options.outputPath ?? join(tmpdir(), 'aiwatch', `adjust-${randomUUID()}.mp4`))
  if (extname(output).toLowerCase() !== '.mp4') throw new Error('outputPath must end in .mp4')
  if (existsSync(output) && options.overwrite !== true) throw new Error(`Output file already exists: ${output}. Set overwrite to true to replace it.`)
  await mkdir(dirname(output), { recursive: true })
  const b = options.brightness ?? 0
  const c = options.contrast ?? 1
  const s = options.saturation ?? 1
  const g = options.gamma ?? 1
  const vf = `eq=brightness=${b}:contrast=${c}:saturation=${s}:gamma=${g}`
  const args = ['-hide_banner', '-loglevel', 'error', '-y', '-i', resolve(source), '-vf', vf, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-c:a', 'aac', '-movflags', '+faststart', output]
  await runBinary(binaries.ffmpeg, args, { timeoutMs: 600000 })
  const outInfo = await probeVideo(output, binaries)
  const outStats = await stat(output)
  return { path: output, sizeBytes: outStats.size, duration: outInfo.duration, videoCodec: outInfo.videoCodec, audioCodec: outInfo.audioCodec, copied: false }
}

export async function xfadeTransition(
  sourceA: string,
  sourceB: string,
  options: { outputPath?: string; overwrite?: boolean; transition?: string; duration?: number },
  binaries: Binaries
): Promise<SavedVideo> {
  const output = resolve(options.outputPath ?? join(tmpdir(), 'aiwatch', `xfade-${randomUUID()}.mp4`))
  if (extname(output).toLowerCase() !== '.mp4') throw new Error('outputPath must end in .mp4')
  if (existsSync(output) && options.overwrite !== true) throw new Error(`Output file already exists: ${output}. Set overwrite to true to replace it.`)
  await mkdir(dirname(output), { recursive: true })
  const infoA = await probeVideo(resolve(sourceA), binaries)
  const infoB = await probeVideo(resolve(sourceB), binaries)
  const dur = Math.min(options.duration ?? 1, infoA.duration, infoB.duration)
  const offset = Math.max(0, infoA.duration - dur)
  const transition = options.transition ?? 'fade'
  const fc = `[0:v][1:v]xfade=transition=${transition}:duration=${dur}:offset=${offset}[v];[0:a][1:a]acrossfade=d=${dur}[a]`
  const args = ['-hide_banner', '-loglevel', 'error', '-y', '-i', resolve(sourceA), '-i', resolve(sourceB), '-filter_complex', fc, '-map', '[v]', '-map', '[a]', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-c:a', 'aac', '-movflags', '+faststart', output]
  await runBinary(binaries.ffmpeg, args, { timeoutMs: 600000 })
  const outInfo = await probeVideo(output, binaries)
  const outStats = await stat(output)
  return { path: output, sizeBytes: outStats.size, duration: outInfo.duration, videoCodec: outInfo.videoCodec, audioCodec: outInfo.audioCodec, copied: false }
}

export async function addAudio(
  source: string,
  audioPath: string,
  options: { outputPath?: string; overwrite?: boolean; replace?: boolean },
  binaries: Binaries
): Promise<SavedVideo> {
  const output = resolve(options.outputPath ?? join(tmpdir(), 'aiwatch', `audio-${randomUUID()}.mp4`))
  if (extname(output).toLowerCase() !== '.mp4') throw new Error('outputPath must end in .mp4')
  if (existsSync(output) && options.overwrite !== true) throw new Error(`Output file already exists: ${output}. Set overwrite to true to replace it.`)
  await mkdir(dirname(output), { recursive: true })
  const args = ['-hide_banner', '-loglevel', 'error', '-y', '-i', resolve(source), '-i', resolve(audioPath)]
  if (options.replace === true) {
    args.push('-map', '0:v', '-map', '1:a')
  } else {
    args.push('-filter_complex', '[0:a][1:a]amix=inputs=2:duration=first[a]', '-map', '0:v', '-map', '[a]')
  }
  args.push('-c:v', 'copy', '-c:a', 'aac', '-shortest', '-movflags', '+faststart', output)
  await runBinary(binaries.ffmpeg, args, { timeoutMs: 600000 })
  const outInfo = await probeVideo(output, binaries)
  const outStats = await stat(output)
  return { path: output, sizeBytes: outStats.size, duration: outInfo.duration, videoCodec: outInfo.videoCodec, audioCodec: outInfo.audioCodec, copied: false }
}
