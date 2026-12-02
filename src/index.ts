export { getBinaries, binaryVersion } from './video/ffmpeg.js'
export { resolveSource } from './video/resolve-source.js'
export { probeVideo } from './video/probe.js'
export { extractFrames, extractFrameAt, computeTimestamps } from './video/extract-frames.js'
export { saveVideo } from './video/save-video.js'
export { createServer, startServer } from './server/mcp-server.js'
export { findClients } from './setup/clients.js'
export { patchConfig } from './setup/patch-config.js'
export { runSetup } from './setup/setup.js'
export type {
  Binaries,
  VideoInfo,
  FrameOptions,
  ExtractedFrame,
  SaveOptions,
  SavedVideo
} from './types.js'
