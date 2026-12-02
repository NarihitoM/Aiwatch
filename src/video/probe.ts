import { runBinary } from './ffmpeg.js'
import type { Binaries, VideoInfo } from '../types.js'

interface ProbeStream {
  codec_type?: string
  codec_name?: string
  width?: number
  height?: number
}

interface ProbeJson {
  format?: {
    duration?: string
    size?: string
    format_name?: string
  }
  streams?: ProbeStream[]
}

export async function probeVideo(path: string, binaries: Binaries): Promise<VideoInfo> {
  const output = await runBinary(
    binaries.ffprobe,
    [
      '-v',
      'error',
      '-show_entries',
      'format=duration,size,format_name:stream=index,codec_type,codec_name,width,height',
      '-of',
      'json',
      path
    ],
    { timeoutMs: 30000 }
  )

  let parsed: ProbeJson
  try {
    parsed = JSON.parse(output.toString('utf8')) as ProbeJson
  } catch {
    throw new Error(`ffprobe returned invalid metadata for ${path}`)
  }

  const streams = parsed.streams ?? []
  const video = streams.find((stream) => stream.codec_type === 'video')
  const audio = streams.find((stream) => stream.codec_type === 'audio')

  if (video === undefined) {
    throw new Error(`No video stream found in ${path}`)
  }

  const duration = Number(parsed.format?.duration ?? '0')
  const sizeBytes = Number(parsed.format?.size ?? '0')

  return {
    duration: Number.isFinite(duration) ? duration : 0,
    width: video.width ?? 0,
    height: video.height ?? 0,
    videoCodec: video.codec_name ?? 'unknown',
    audioCodec: audio?.codec_name ?? null,
    sizeBytes: Number.isFinite(sizeBytes) ? sizeBytes : 0,
    format: parsed.format?.format_name ?? 'unknown'
  }
}
