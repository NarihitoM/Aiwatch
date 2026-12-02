import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  computeTimestamps,
  extractFrames,
  getBinaries,
  probeVideo,
  saveVideo
} from '../dist/index.js'

let binaries = null
try {
  binaries = getBinaries()
} catch {
  binaries = null
}

test('computeTimestamps spreads frames evenly inside the requested span', () => {
  assert.deepEqual(computeTimestamps(10, 4), [1.25, 3.75, 6.25, 8.75])
  assert.deepEqual(computeTimestamps(10, 2, 2, 4), [3, 5])
  assert.throws(() => computeTimestamps(10, 33), /frames must be/)
  assert.throws(() => computeTimestamps(10, 2, 10), /beyond the end/)
})

test('extracts frames and saves mp4 files', { skip: binaries === null }, async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'aiwatch-video-'))
  t.after(() => rm(directory, { recursive: true, force: true }))

  const source = join(directory, 'sample.mp4')
  const generated = spawnSync(
    binaries.ffmpeg,
    [
      '-hide_banner',
      '-loglevel',
      'error',
      '-y',
      '-f',
      'lavfi',
      '-i',
      'testsrc=size=320x180:rate=10',
      '-t',
      '2',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      source
    ],
    { windowsHide: true }
  )
  assert.equal(generated.status, 0)

  const info = await probeVideo(source, binaries)
  assert.equal(info.width, 320)
  assert.equal(info.height, 180)
  assert.ok(info.duration > 1.8 && info.duration < 2.2)

  const frames = await extractFrames(source, info, { frames: 3 }, binaries)
  assert.equal(frames.length, 3)
  for (const frame of frames) {
    const bytes = Buffer.from(frame.data, 'base64')
    assert.equal(bytes[0], 0xff)
    assert.equal(bytes[1], 0xd8)
    assert.ok(bytes.length > 100)
  }

  const copied = await saveVideo(source, { outputPath: join(directory, 'copy.mp4') }, binaries)
  assert.equal(copied.copied, true)
  assert.ok(copied.sizeBytes > 0)

  const transcoded = await saveVideo(
    source,
    { outputPath: join(directory, 'trimmed.mp4'), duration: 1 },
    binaries
  )
  assert.equal(transcoded.videoCodec, 'h264')
  assert.ok(transcoded.duration <= 1.2)

  await assert.rejects(
    () => saveVideo(source, { outputPath: join(directory, 'trimmed.mp4') }, binaries),
    /already exists/
  )
})
