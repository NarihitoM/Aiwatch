import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { copyFile, mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const outputRoot = join(root, 'packages')

const MANIFEST = [
  {
    id: 'win32-x64',
    os: 'win32',
    cpu: 'x64',
    url: 'https://github.com/FFmpeg-Builds/FFmpeg-Builds/releases/download/latest/ffmpeg-n9.1-latest-win64-gpl-9.1.zip',
    archiveSha256: 'a1192a0a4fe1fd9024a308fcb0d4de244fd9926739ca6cbaed9922339f85d4f7',
    ffmpeg: 'ffmpeg.exe',
    ffprobe: 'ffprobe.exe'
  },
  {
    id: 'linux-x64',
    os: 'linux',
    cpu: 'x64',
    url: 'https://github.com/FFmpeg-Builds/FFmpeg-Builds/releases/download/latest/ffmpeg-n9.1-latest-linux64-gpl-9.1.tar.xz',
    archiveSha256: 'c166695cbc22fb2ddae6341f56d093d1009f8adac24edf41486b1d18f84d76ef',
    ffmpeg: 'ffmpeg',
    ffprobe: 'ffprobe'
  },
  {
    id: 'linux-arm64',
    os: 'linux',
    cpu: 'arm64',
    url: 'https://github.com/FFmpeg-Builds/FFmpeg-Builds/releases/download/latest/ffmpeg-n9.1-latest-linuxarm64-gpl-9.1.tar.xz',
    archiveSha256: '78961a6797ffdd962f352ec49f0745b96ad9f5a9480d5bf58d04915f074ff5e4',
    ffmpeg: 'ffmpeg',
    ffprobe: 'ffprobe'
  },
  {
    id: 'darwin-arm64',
    os: 'darwin',
    cpu: 'arm64',
    url: 'https://www.osxexperts.net/ffmpeg91arm.zip',
    ffmpeg: 'ffmpeg',
    ffmpegSha256: 'f3cc9de031a39020b7285a62667b951949a0377483b7cbf708c7126234fda34f',
    ffprobeUrl: 'https://www.osxexperts.net/ffprobe91arm.zip',
    ffprobe: 'ffprobe',
    ffprobeSha256: 'a663dbfafcd144f441834bc4af50077ccb969b635775612e5eddb6574f2caed0'
  },
  {
    id: 'darwin-x64',
    os: 'darwin',
    cpu: 'x64',
    url: 'https://www.osxexperts.net/ffmpeg80intel.zip',
    ffmpeg: 'ffmpeg',
    ffmpegSha256: 'df3f1e3facdc1ae0ad0bd898cdfb072fbc9641bf47b11f172844525a05db8d11',
    ffprobeUrl: 'https://www.osxexperts.net/ffprobe80intel.zip',
    ffprobe: 'ffprobe',
    ffprobeSha256: '5228e651e2bd67bb55819b27f6138351587b16d2b87446007bf35b7cf930d891'
  }
]

function sha256(path) {
  return createHash('sha256').update(Buffer.from(readFileSync(path))).digest('hex')
}

function fail(message) {
  throw new Error(message)
}

async function download(url, destination) {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(600000),
    redirect: 'follow',
    headers: { 'user-agent': 'aiwatch-binaries/1.0' }
  })
  if (!response.ok) {
    fail(`Download failed with HTTP ${response.status}: ${url}`)
  }
  const buffer = Buffer.from(await response.arrayBuffer())
  await writeFile(destination, buffer)
  return buffer
}

async function extract(archive, directory) {
  const result = spawnSync('tar', ['-xf', archive, '-C', directory], {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 300000
  })
  if (result.status !== 0) {
    fail(`Could not extract ${archive}: ${(result.stderr ?? '').trim()}`)
  }
}

async function findFile(directory, name) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name)
    if (entry.isFile() && entry.name === name) {
      return path
    }
    if (entry.isDirectory()) {
      const found = await findFile(path, name)
      if (found !== null) {
        return found
      }
    }
  }
  return null
}

function versionOf(binary) {
  const result = spawnSync(binary, ['-version'], {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 30000
  })
  const line = (result.stdout ?? '').split('\n')[0] ?? ''
  return line.trim() || 'unknown'
}

async function buildEntry(entry) {
  const work = await mkdtemp(join(tmpdir(), `aiwatch-bin-${entry.id}-`))
  const packageDir = join(outputRoot, `ffmpeg-${entry.id}`)

  try {
    const archive = join(work, basename(new URL(entry.url).pathname))
    const bytes = await download(entry.url, archive)

    if (entry.archiveSha256 !== undefined && sha256(archive) !== entry.archiveSha256) {
      fail(`Archive checksum mismatch for ${entry.id}`)
    }

    const extracted = join(work, 'extracted')
    await mkdir(extracted, { recursive: true })
    await extract(archive, extracted)

    const ffmpegSource = await findFile(extracted, entry.ffmpeg)
    const ffprobeSource = await findFile(extracted, entry.ffprobe)
    if (ffmpegSource === null || ffprobeSource === null) {
      fail(`Could not find ffmpeg/ffprobe inside ${entry.url}`)
    }

    for (const [path, expected] of [
      [ffmpegSource, entry.ffmpegSha256],
      [ffprobeSource, entry.ffprobeSha256]
    ]) {
      if (expected !== undefined && sha256(path) !== expected) {
        fail(`Binary checksum mismatch for ${basename(path)} (${entry.id})`)
      }
    }

    if (entry.ffprobeUrl !== undefined) {
      const probeArchive = join(work, `ffprobe-${entry.id}.zip`)
      await download(entry.ffprobeUrl, probeArchive)
      const probeDir = join(work, 'ffprobe')
      await mkdir(probeDir, { recursive: true })
      await extract(probeArchive, probeDir)
      const found = await findFile(probeDir, entry.ffprobe)
      if (found === null) {
        fail(`Could not find ffprobe inside ${entry.ffprobeUrl}`)
      }
      if (entry.ffprobeSha256 !== undefined && sha256(found) !== entry.ffprobeSha256) {
        fail(`ffprobe checksum mismatch for ${entry.id}`)
      }
      await copyFile(found, ffprobeSource)
    }

    await mkdir(packageDir, { recursive: true })
    await copyFile(ffmpegSource, join(packageDir, entry.ffmpeg))
    await copyFile(ffprobeSource, join(packageDir, entry.ffprobe))

    const licenseSource = await findFile(extracted, 'LICENSE')
    if (licenseSource !== null) {
      await copyFile(licenseSource, join(packageDir, 'LICENSE'))
    }

    const packageJson = {
      name: `aiwatch-ffmpeg-${entry.id}`,
      version: '1.0.0',
      description: `ffmpeg and ffprobe binaries for aiwatch on ${entry.os}-${entry.cpu}`,
      license: 'GPL-3.0-or-later',
      os: [entry.os],
      cpu: [entry.cpu],
      files: [entry.ffmpeg, entry.ffprobe, 'LICENSE', 'README.md']
    }
    await writeFile(join(packageDir, 'package.json'), `${JSON.stringify(packageJson, null, 2)}\n`)

    const ffmpegVersion = versionOf(join(packageDir, entry.ffmpeg))
    const ffprobeVersion = versionOf(join(packageDir, entry.ffprobe))
    await writeFile(
      join(packageDir, 'README.md'),
      [
        `# aiwatch-ffmpeg-${entry.id}`,
        '',
        `ffmpeg and ffprobe binaries for ${entry.os}-${entry.cpu}.`,
        '',
        `- ffmpeg: ${ffmpegVersion}`,
        `- ffprobe: ${ffprobeVersion}`,
        `- source: ${entry.url}`,
        '',
        'These binaries are distributed under their upstream GPL license.'
      ].join('\n')
    )

    console.log(`[${entry.id}] ${ffmpegVersion}`)
    console.log(`[${entry.id}] ${ffprobeVersion}`)
    console.log(`[${entry.id}] wrote ${packageDir} (${Math.round(bytes.length / 1024 / 1024)} MB archive)`)
  } finally {
    await rm(work, { recursive: true, force: true })
  }
}

async function main() {
  const only = process.argv.find((arg) => arg.startsWith('--only='))?.slice('--only='.length)
  const entries = only === undefined ? MANIFEST : MANIFEST.filter((entry) => entry.id === only)

  if (entries.length === 0) {
    fail(`Unknown platform: ${only}`)
  }

  for (const entry of entries) {
    await buildEntry(entry)
  }
}

await main()
