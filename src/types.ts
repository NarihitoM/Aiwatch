export interface Binaries {
  ffmpeg: string
  ffprobe: string
  source: string
}

export interface VideoInfo {
  duration: number
  width: number
  height: number
  videoCodec: string
  audioCodec: string | null
  sizeBytes: number
  format: string
}

export interface FrameOptions {
  frames?: number
  start?: number
  duration?: number
  maxWidth?: number
}

export interface ExtractedFrame {
  timestamp: number
  data: string
  mimeType: 'image/jpeg'
  bytes: number
}

export interface SaveOptions {
  outputPath?: string
  overwrite?: boolean
  start?: number
  duration?: number
  maxSizeMB?: number
  filter?: string
}

export interface SavedVideo {
  path: string
  sizeBytes: number
  duration: number
  videoCodec: string
  audioCodec: string | null
  copied: boolean
}
