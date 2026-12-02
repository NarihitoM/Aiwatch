import { runBinary } from './ffmpeg.js'
import type { Binaries, ExtractedFrame, FrameOptions, VideoInfo } from '../types.js'

export function computeTimestamps(
  duration: number,
  count: number,
  start = 0,
  requestedDuration?: number
): number[] {
  if (!Number.isFinite(duration) || duration <= 0) {
    throw new Error('Could not determine the video duration')
  }
  if (!Number.isInteger(count) || count < 1 || count > 32) {
    throw new Error('frames must be an integer from 1 to 32')
  }

  const from = Math.max(0, start)
  const available = Math.max(0, duration - from)
  const span = requestedDuration === undefined ? available : Math.min(requestedDuration, available)

  if (span <= 0) {
    throw new Error('start is at or beyond the end of the video')
  }

  return Array.from({ length: count }, (_, index) => from + ((index + 0.5) * span) / count)
}

async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length)
  let cursor = 0

  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    for (;;) {
      const index = cursor++
      if (index >= items.length) {
        return
      }
      results[index] = await worker(items[index]!, index)
    }
  })

  await Promise.all(runners)
  return results
}

async function captureFrame(
  path: string,
  timestamp: number,
  maxWidth: number,
  binaries: Binaries
): Promise<ExtractedFrame> {
  const scale = `scale='min(${maxWidth},iw)':-2`
  const jpeg = await runBinary(
    binaries.ffmpeg,
    [
      '-hide_banner',
      '-loglevel',
      'error',
      '-y',
      '-ss',
      timestamp.toFixed(3),
      '-i',
      path,
      '-frames:v',
      '1',
      '-vf',
      scale,
      '-q:v',
      '5',
      '-f',
      'image2pipe',
      '-vcodec',
      'mjpeg',
      'pipe:1'
    ],
    { timeoutMs: 60000 }
  )

  if (jpeg.length < 4 || jpeg[0] !== 0xff || jpeg[1] !== 0xd8) {
    throw new Error(`ffmpeg did not return a JPEG frame at ${timestamp.toFixed(2)}s`)
  }

  return {
    timestamp,
    data: jpeg.toString('base64'),
    mimeType: 'image/jpeg' as const,
    bytes: jpeg.length
  }
}

export async function extractFrameAt(
  path: string,
  timestamp: number,
  maxWidth: number,
  binaries: Binaries
): Promise<ExtractedFrame> {
  return captureFrame(path, Math.max(0, timestamp), Math.max(64, Math.floor(maxWidth)), binaries)
}

export async function extractFrames(
  path: string,
  info: VideoInfo,
  options: FrameOptions,
  binaries: Binaries
): Promise<ExtractedFrame[]> {
  const count = options.frames ?? 8
  const maxWidth = Math.max(64, Math.floor(options.maxWidth ?? 768))
  const timestamps = computeTimestamps(info.duration, count, options.start ?? 0, options.duration)

  return mapWithConcurrency(timestamps, 4, (timestamp) => captureFrame(path, timestamp, maxWidth, binaries))
}
