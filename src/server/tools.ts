import { z } from 'zod'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { getBinaries } from '../video/ffmpeg.js'
import { resolveSource } from '../video/resolve-source.js'
import { probeVideo } from '../video/probe.js'
import { extractFrameAt, extractFrames } from '../video/extract-frames.js'
import { saveVideo } from '../video/save-video.js'

const sourceField = z.string().describe('Local video file path or http(s) URL to a video')
const maxWidthField = z
  .number()
  .int()
  .min(64)
  .max(2048)
  .default(768)
  .describe('Maximum frame width in pixels; smaller frames use less context')

function success(text: string): CallToolResult {
  return { content: [{ type: 'text', text }] }
}

function failure(error: unknown): CallToolResult {
  const message = error instanceof Error ? error.message : String(error)
  return { content: [{ type: 'text', text: `aiwatch error: ${message}` }], isError: true }
}

function describe(info: {
  duration: number
  width: number
  height: number
  videoCodec: string
  audioCodec: string | null
  sizeBytes: number
}): string {
  return [
    `Duration: ${info.duration.toFixed(2)}s`,
    `Resolution: ${info.width}x${info.height}`,
    `Video: ${info.videoCodec}`,
    `Audio: ${info.audioCodec ?? 'none'}`,
    `Size: ${info.sizeBytes} bytes`
  ].join(' | ')
}

export function registerTools(server: McpServer): void {
  server.registerTool(
    'inspect_video',
    {
      title: 'Inspect video',
      description: 'Read video metadata without extracting frames. Use this before watch_video.',
      inputSchema: { source: sourceField }
    },
    async ({ source }) => {
      try {
        const binaries = getBinaries()
        const resolved = await resolveSource(source)
        try {
          const info = await probeVideo(resolved.path, binaries)
          return success(`Source: ${source}\n${describe(info)}`)
        } finally {
          await resolved.cleanup()
        }
      } catch (error) {
        return failure(error)
      }
    }
  )

  server.registerTool(
    'watch_video',
    {
      title: 'Watch video',
      description:
        'Extract evenly spaced frames from a local video or URL and return them as images for your own vision model to interpret.',
      inputSchema: {
        source: sourceField,
        frames: z
          .number()
          .int()
          .min(1)
          .max(32)
          .default(8)
          .describe('Number of evenly spaced frames to return'),
        start: z.number().min(0).optional().describe('Start time in seconds'),
        duration: z.number().positive().optional().describe('How many seconds of the video to cover'),
        maxWidth: maxWidthField,
        query: z.string().optional().describe('Optional instruction returned alongside the frames')
      }
    },
    async ({ source, frames, start, duration, maxWidth, query }) => {
      try {
        const binaries = getBinaries()
        const resolved = await resolveSource(source)
        try {
          const info = await probeVideo(resolved.path, binaries)
          const extracted = await extractFrames(
            resolved.path,
            info,
            { frames, start, duration, maxWidth },
            binaries
          )

          const content: CallToolResult['content'] = [
            {
              type: 'text',
              text: [
                `Source: ${source}`,
                describe(info),
                `Extracted ${extracted.length} frame(s) at: ${extracted.map((frame) => `${frame.timestamp.toFixed(2)}s`).join(', ')}`,
                query === undefined ? '' : `Instruction: ${query}`
              ]
                .filter((line) => line !== '')
                .join('\n')
            }
          ]

          for (const frame of extracted) {
            content.push({ type: 'image', data: frame.data, mimeType: frame.mimeType })
          }

          return { content }
        } finally {
          await resolved.cleanup()
        }
      } catch (error) {
        return failure(error)
      }
    }
  )

  server.registerTool(
    'frame_at',
    {
      title: 'Frame at timestamp',
      description: 'Extract a single frame at an exact timestamp and return it as an image.',
      inputSchema: {
        source: sourceField,
        timestamp: z.number().min(0).describe('Timestamp in seconds'),
        maxWidth: maxWidthField
      }
    },
    async ({ source, timestamp, maxWidth }) => {
      try {
        const binaries = getBinaries()
        const resolved = await resolveSource(source)
        try {
          const frame = await extractFrameAt(resolved.path, timestamp, maxWidth, binaries)
          const content: CallToolResult['content'] = [
            { type: 'text', text: `Frame at ${frame.timestamp.toFixed(3)}s from ${source}` },
            { type: 'image', data: frame.data, mimeType: frame.mimeType }
          ]
          return { content }
        } finally {
          await resolved.cleanup()
        }
      } catch (error) {
        return failure(error)
      }
    }
  )

  server.registerTool(
    'save_video',
    {
      title: 'Save video as mp4',
      description:
        'Save a local video or URL (including .m3u8) as an mp4 file. Copies bytes when already h264/aac, otherwise transcodes with libx264/aac.',
      inputSchema: {
        source: sourceField,
        outputPath: z.string().optional().describe('Destination .mp4 path; defaults to a temporary directory'),
        overwrite: z.boolean().default(false).describe('Replace the output file if it already exists'),
        start: z.number().min(0).optional().describe('Trim start in seconds'),
        duration: z.number().positive().optional().describe('Trim length in seconds'),
        maxSizeMB: z.number().min(1).max(4096).default(200).describe('Download size limit in MB')
      }
    },
    async ({ source, outputPath, overwrite, start, duration, maxSizeMB }) => {
      try {
        const binaries = getBinaries()
        const saved = await saveVideo(
          source,
          { outputPath, overwrite, start, duration, maxSizeMB },
          binaries
        )
        return success(
          [
            `Saved: ${saved.path}`,
            `Size: ${saved.sizeBytes} bytes`,
            `Duration: ${saved.duration.toFixed(2)}s`,
            `Video: ${saved.videoCodec} | Audio: ${saved.audioCodec ?? 'none'}`,
            saved.copied ? 'Copied without re-encoding' : 'Transcoded to h264/aac with +faststart'
          ].join('\n')
        )
      } catch (error) {
        return failure(error)
      }
    }
  )
}
