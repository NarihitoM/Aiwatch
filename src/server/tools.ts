import { z } from 'zod'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { getBinaries } from '../video/ffmpeg.js'
import { resolveSource } from '../video/resolve-source.js'
import { probeVideo } from '../video/probe.js'
import { extractFrameAt, extractFrames } from '../video/extract-frames.js'
import { saveVideo, concatVideos, extractAudio, burnSubtitles, imageToVideo, addTextOverlay, overlayImage, fadeVideo, changeSpeed, adjustVideo, xfadeTransition, addAudio } from '../video/save-video.js'
import type { Binaries, SaveOptions } from '../types.js'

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

async function saveResult(source: string, options: SaveOptions, binaries: Binaries): Promise<CallToolResult> {
  const saved = await saveVideo(source, options, binaries)
  return success([
    `Saved: ${saved.path}`,
    `Size: ${saved.sizeBytes} bytes`,
    `Duration: ${saved.duration.toFixed(2)}s`,
    `Video: ${saved.videoCodec} | Audio: ${saved.audioCodec ?? 'none'}`,
    saved.copied ? 'Copied without re-encoding' : 'Transcoded to h264/aac with +faststart'
  ].join('\n'))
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

  server.registerTool(
    'trim_video',
    {
      title: 'Trim video',
      description: 'Trim a local video or URL to a timeframe (start plus duration) and save it as an mp4.',
      inputSchema: {
        source: sourceField,
        start: z.number().min(0).optional().describe('Start time in seconds'),
        duration: z.number().positive().optional().describe('Length in seconds to keep'),
        outputPath: z.string().optional().describe('Destination .mp4 path; defaults to a temporary directory'),
        overwrite: z.boolean().default(false).describe('Replace the output file if it already exists'),
        maxSizeMB: z.number().min(1).max(4096).default(200).describe('Download size limit in MB')
      }
    },
    async ({ source, start, duration, outputPath, overwrite, maxSizeMB }) => {
      try {
        const binaries = getBinaries()
        const saved = await saveVideo(source, { outputPath, overwrite, start, duration, maxSizeMB }, binaries)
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

  server.registerTool(
    'crop_video',
    {
      title: 'Crop video',
      description: 'Crop a local video or URL to a region of the frame and save as mp4.',
      inputSchema: {
        source: sourceField,
        start: z.number().min(0).optional().describe('Crop start in seconds'),
        duration: z.number().positive().optional().describe('Crop length in seconds'),
        width: z.number().int().min(1).max(8192).describe('Crop width in pixels'),
        height: z.number().int().min(1).max(8192).describe('Crop height in pixels'),
        offsetX: z.number().int().min(0).optional().describe('Crop x offset in pixels'),
        offsetY: z.number().int().min(0).optional().describe('Crop y offset in pixels'),
        outputPath: z.string().optional().describe('Destination .mp4 path; defaults to a temporary directory'),
        overwrite: z.boolean().default(false).describe('Replace the output file if it already exists'),
        maxSizeMB: z.number().min(1).max(4096).default(200).describe('Download size limit in MB')
      }
    },
    async ({ source, start, duration, width, height, offsetX, offsetY, outputPath, overwrite, maxSizeMB }) => {
      try {
        const binaries = getBinaries()
        const filter = `crop=${width}:${height}:${offsetX ?? 0}:${offsetY ?? 0}`
        const result = await saveResult(source, { outputPath, overwrite, start, duration, maxSizeMB, filter }, binaries)
        return result
      } catch (error) {
        return failure(error)
      }
    }
  )

  server.registerTool(
    'resize_video',
    {
      title: 'Resize video',
      description: 'Resize a local video or URL to the given dimensions and save as mp4.',
      inputSchema: {
        source: sourceField,
        width: z.number().int().min(1).max(8192).describe('Resize width in pixels'),
        height: z.number().int().min(1).max(8192).describe('Resize height in pixels'),
        outputPath: z.string().optional().describe('Destination .mp4 path; defaults to a temporary directory'),
        overwrite: z.boolean().default(false).describe('Replace the output file if it already exists'),
        maxSizeMB: z.number().min(1).max(4096).default(200).describe('Download size limit in MB')
      }
    },
    async ({ source, width, height, outputPath, overwrite, maxSizeMB }) => {
      try {
        const binaries = getBinaries()
        const filter = `scale=${width}:${height}`
        const result = await saveResult(source, { outputPath, overwrite, maxSizeMB, filter }, binaries)
        return result
      } catch (error) {
        return failure(error)
      }
    }
  )

  server.registerTool(
    'rotate_video',
    {
      title: 'Rotate video',
      description: 'Rotate a local video or URL by 90, 180 or 270 degrees and save as mp4.',
      inputSchema: {
        source: sourceField,
        rotation: z.number().int().min(0).max(270).describe('Rotation in degrees; use 90, 180 or 270'),
        outputPath: z.string().optional().describe('Destination .mp4 path; defaults to a temporary directory'),
        overwrite: z.boolean().default(false).describe('Replace the output file if it already exists'),
        maxSizeMB: z.number().min(1).max(4096).default(200).describe('Download size limit in MB')
      }
    },
    async ({ source, rotation, outputPath, overwrite, maxSizeMB }) => {
      try {
        const binaries = getBinaries()
        const filter = `rotate=${rotation}`
        const result = await saveResult(source, { outputPath, overwrite, maxSizeMB, filter }, binaries)
        return result
      } catch (error) {
        return failure(error)
      }
    }
  )

  server.registerTool(
    'concat_videos',
    {
      title: 'Concat videos',
      description: 'Concatenate multiple local videos into one mp4.',
      inputSchema: {
        sources: z.array(z.string()).min(1).max(10).describe('Local video file paths to concatenate in order'),
        outputPath: z.string().optional().describe('Destination .mp4 path; defaults to a temporary directory'),
        overwrite: z.boolean().default(false).describe('Replace the output file if it already exists')
      }
    },
    async ({ sources, outputPath, overwrite }) => {
      try {
        const binaries = getBinaries()
        const saved = await concatVideos(sources, { outputPath, overwrite }, binaries)
        return success([
          `Saved: ${saved.path}`,
          `Size: ${saved.sizeBytes} bytes`,
          `Duration: ${saved.duration.toFixed(2)}s`,
          `Video: ${saved.videoCodec} | Audio: ${saved.audioCodec ?? 'none'}`,
          `Concatenated ${sources.length} source(s)`
        ].join('\n'))
      } catch (error) {
        return failure(error)
      }
    }
  )

  server.registerTool(
    'extract_audio',
    {
      title: 'Extract audio',
      description: 'Extract audio from a local video as mp3 or wav.',
      inputSchema: {
        source: sourceField,
        format: z.enum(['mp3', 'wav']).default('mp3').describe('Audio output format'),
        outputPath: z.string().optional().describe('Destination file path; defaults to a temporary directory'),
        overwrite: z.boolean().default(false).describe('Replace the output file if it already exists')
      }
    },
    async ({ source, format, outputPath, overwrite }) => {
      try {
        const binaries = getBinaries()
        const saved = await extractAudio(source, { outputPath, overwrite, format }, binaries)
        return success([
          `Saved: ${saved.path}`,
          `Size: ${saved.sizeBytes} bytes`,
          `Duration: ${saved.duration.toFixed(2)}s`,
          `Audio: ${saved.audioCodec ?? 'none'}`
        ].join('\n'))
      } catch (error) {
        return failure(error)
      }
    }
  )

  server.registerTool(
    'burn_subtitles',
    {
      title: 'Burn subtitles',
      description: 'Burn subtitles into a local video and save as mp4.',
      inputSchema: {
        source: sourceField,
        subtitlePath: z.string().describe('Path to the subtitle file (srt or vtt)'),
        outputPath: z.string().optional().describe('Destination .mp4 path; defaults to a temporary directory'),
        overwrite: z.boolean().default(false).describe('Replace the output file if it already exists')
      }
    },
    async ({ source, subtitlePath, outputPath, overwrite }) => {
      try {
        const binaries = getBinaries()
        const saved = await burnSubtitles(source, subtitlePath, { outputPath, overwrite }, binaries)
        return success([
          `Saved: ${saved.path}`,
          `Size: ${saved.sizeBytes} bytes`,
          `Duration: ${saved.duration.toFixed(2)}s`
        ].join('\n'))
      } catch (error) {
        return failure(error)
      }
    }
  )
  server.registerTool(
    'image_to_video',
    {
      title: 'Image to video',
      description: 'Create an mp4 video from a still image, optionally with audio.',
      inputSchema: {
        imagePath: z.string().describe('Path to the image file'),
        duration: z.number().positive().default(5).describe('Video duration in seconds'),
        width: z.number().int().min(1).max(4096).default(1280).describe('Output width in pixels'),
        height: z.number().int().min(1).max(4096).default(720).describe('Output height in pixels'),
        audioPath: z.string().optional().describe('Optional audio file path'),
        outputPath: z.string().optional().describe('Destination .mp4 path; defaults to a temporary directory'),
        overwrite: z.boolean().default(false).describe('Replace the output file if it already exists')
      }
    },
    async ({ imagePath, duration, width, height, audioPath, outputPath, overwrite }) => {
      try {
        const binaries = getBinaries()
        const saved = await imageToVideo(imagePath, { outputPath, overwrite, duration, width, height, audioPath }, binaries)
        return success([`Saved: ${saved.path}`, `Size: ${saved.sizeBytes} bytes`, `Duration: ${saved.duration.toFixed(2)}s`].join('\n'))
      } catch (error) { return failure(error) }
    }
  )

  server.registerTool(
    'add_text_overlay',
    {
      title: 'Add text overlay',
      description: 'Add text overlay to a video and save as mp4.',
      inputSchema: {
        source: sourceField,
        text: z.string().describe('Text to draw on the video'),
        x: z.string().optional().describe('X position expression (ffmpeg), default centered'),
        y: z.string().optional().describe('Y position expression (ffmpeg), default centered'),
        fontsize: z.number().int().min(8).max(200).default(36).describe('Font size'),
        fontcolor: z.string().default('white').describe('Font color'),
        start: z.number().min(0).optional().describe('Start time in seconds'),
        end: z.number().min(0).optional().describe('End time in seconds'),
        outputPath: z.string().optional().describe('Destination .mp4 path; defaults to a temporary directory'),
        overwrite: z.boolean().default(false).describe('Replace the output file if it already exists')
      }
    },
    async ({ source, text, x, y, fontsize, fontcolor, start, end, outputPath, overwrite }) => {
      try {
        const binaries = getBinaries()
        const saved = await addTextOverlay(source, { outputPath, overwrite, text, x, y, fontsize, fontcolor, start, end }, binaries)
        return success([`Saved: ${saved.path}`, `Size: ${saved.sizeBytes} bytes`, `Duration: ${saved.duration.toFixed(2)}s`].join('\n'))
      } catch (error) { return failure(error) }
    }
  )

  server.registerTool(
    'overlay_image',
    {
      title: 'Overlay image',
      description: 'Overlay an image onto a video and save as mp4.',
      inputSchema: {
        source: sourceField,
        imagePath: z.string().describe('Path to the image to overlay'),
        x: z.string().optional().describe('X position expression (ffmpeg), default 0'),
        y: z.string().optional().describe('Y position expression (ffmpeg), default 0'),
        start: z.number().min(0).optional().describe('Start time in seconds'),
        end: z.number().min(0).optional().describe('End time in seconds'),
        outputPath: z.string().optional().describe('Destination .mp4 path; defaults to a temporary directory'),
        overwrite: z.boolean().default(false).describe('Replace the output file if it already exists')
      }
    },
    async ({ source, imagePath, x, y, start, end, outputPath, overwrite }) => {
      try {
        const binaries = getBinaries()
        const saved = await overlayImage(source, imagePath, { outputPath, overwrite, x, y, start, end }, binaries)
        return success([`Saved: ${saved.path}`, `Size: ${saved.sizeBytes} bytes`, `Duration: ${saved.duration.toFixed(2)}s`].join('\n'))
      } catch (error) { return failure(error) }
    }
  )

  server.registerTool(
    'fade_video',
    {
      title: 'Fade video',
      description: 'Apply fade in/out to video and audio.',
      inputSchema: {
        source: sourceField,
        fadeIn: z.number().min(0).optional().describe('Fade in duration in seconds'),
        fadeOut: z.number().min(0).optional().describe('Fade out duration in seconds'),
        outputPath: z.string().optional().describe('Destination .mp4 path'),
        overwrite: z.boolean().default(false).describe('Replace output if exists')
      }
    },
    async ({ source, fadeIn, fadeOut, outputPath, overwrite }) => {
      try { const binaries = getBinaries(); const saved = await fadeVideo(source, { outputPath, overwrite, fadeIn, fadeOut }, binaries); return success(`Saved: ${saved.path}\nDuration: ${saved.duration.toFixed(2)}s`) } catch (e) { return failure(e) }
    }
  )
  server.registerTool(
    'change_speed',
    {
      title: 'Change speed',
      description: 'Change video and audio playback speed.',
      inputSchema: { source: sourceField, speed: z.number().min(0.25).max(4).describe('Speed multiplier (0.25-4)'), outputPath: z.string().optional().describe('Destination .mp4 path'), overwrite: z.boolean().default(false).describe('Replace output if exists') }
    },
    async ({ source, speed, outputPath, overwrite }) => { try { const binaries = getBinaries(); const saved = await changeSpeed(source, { outputPath, overwrite, speed }, binaries); return success(`Saved: ${saved.path}\nDuration: ${saved.duration.toFixed(2)}s`) } catch (e) { return failure(e) } }
  )
  server.registerTool(
    'adjust_video',
    {
      title: 'Adjust video',
      description: 'Adjust brightness, contrast, saturation, gamma.',
      inputSchema: { source: sourceField, brightness: z.number().optional().describe('Brightness (-1 to 1)'), contrast: z.number().optional().describe('Contrast (0-2)'), saturation: z.number().optional().describe('Saturation (0-3)'), gamma: z.number().optional().describe('Gamma (0.1-10)'), outputPath: z.string().optional().describe('Destination .mp4 path'), overwrite: z.boolean().default(false).describe('Replace output if exists') }
    },
    async ({ source, brightness, contrast, saturation, gamma, outputPath, overwrite }) => { try { const binaries = getBinaries(); const saved = await adjustVideo(source, { outputPath, overwrite, brightness, contrast, saturation, gamma }, binaries); return success(`Saved: ${saved.path}\nDuration: ${saved.duration.toFixed(2)}s`) } catch (e) { return failure(e) } }
  )
  server.registerTool(
    'xfade_transition',
    {
      title: 'Crossfade transition',
      description: 'Join two videos with an xfade transition.',
      inputSchema: { sourceA: z.string().describe('First video path'), sourceB: z.string().describe('Second video path'), transition: z.string().default('fade').describe('Transition name (fade, wipeleft, slideup, etc.)'), duration: z.number().positive().default(1).describe('Transition duration seconds'), outputPath: z.string().optional().describe('Destination .mp4 path'), overwrite: z.boolean().default(false).describe('Replace output if exists') }
    },
    async ({ sourceA, sourceB, transition, duration, outputPath, overwrite }) => { try { const binaries = getBinaries(); const saved = await xfadeTransition(sourceA, sourceB, { outputPath, overwrite, transition, duration }, binaries); return success(`Saved: ${saved.path}\nDuration: ${saved.duration.toFixed(2)}s`) } catch (e) { return failure(e) } }
  )
  server.registerTool(
    'add_audio',
    {
      title: 'Add audio',
      description: 'Add or replace audio track on a video.',
      inputSchema: { source: sourceField, audioPath: z.string().describe('Audio file path'), replace: z.boolean().default(false).describe('Replace existing audio instead of mixing'), outputPath: z.string().optional().describe('Destination .mp4 path'), overwrite: z.boolean().default(false).describe('Replace output if exists') }
    },
    async ({ source, audioPath, replace, outputPath, overwrite }) => { try { const binaries = getBinaries(); const saved = await addAudio(source, audioPath, { outputPath, overwrite, replace }, binaries); return success(`Saved: ${saved.path}\nDuration: ${saved.duration.toFixed(2)}s`) } catch (e) { return failure(e) } }
  )

}
