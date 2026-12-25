import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AddonContext, IMediaTranscodeProvider } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { MediaTranscodeAddon } from '../media-transcode.addon.js'
import { SETTINGS_CAP } from '../settings.js'
import { type AddonWorld, addonContext, type RecordingLogger, until } from './fixtures.js'

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}
const isProvider = (value: object | undefined): value is IMediaTranscodeProvider =>
  value !== undefined && 'start' in value && 'renew' in value && 'close' in value

describe('the addon', () => {
  let root: string
  let dataDir: string
  let chosen: string
  let world: AddonWorld
  let addon: MediaTranscodeAddon | null

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'convert-addon-'))
    dataDir = join(root, 'data')
    chosen = join(root, 'shared')
    mkdirSync(dataDir)
    mkdirSync(chosen)
    writeFileSync(join(chosen, 'holiday.mkv'), 'mine')
    world = { dataDir, store: {}, ffmpegPath: '/nowhere/ffmpeg', onServe: () => undefined }
    addon = null
  })
  afterEach(async () => {
    await addon?.shutdown()
    rmSync(root, { recursive: true, force: true })
  })

  const boot = async (): Promise<{
    readonly provider: IMediaTranscodeProvider
    readonly logger: RecordingLogger
  }> => {
    const { context, logger }: { context: AddonContext; logger: RecordingLogger } =
      addonContext(world)
    addon = new MediaTranscodeAddon()
    const init = await addon.initialize(context)
    const [registration] = init?.providers ?? []
    const provider = registration?.provider
    if (!isProvider(provider)) throw new Error('no provider')
    return { provider, logger }
  }
  const choose = (tempFolder: string): Promise<void> => {
    if (addon === null) throw new Error('not started')
    return addon.updateScopedSettings('cluster', SETTINGS_CAP, { tempFolder })
  }
  const leave = (folder: string): string => {
    const old = join(folder, 'old-session')
    mkdirSync(old, { recursive: true })
    writeFileSync(join(old, 's1.m4s'), 'left')
    return old
  }
  /** The one folder this hub has inside a chosen one. */
  const ownIn = (folder: string): string => {
    const parent = join(folder, 'dominevo-conversion')
    const [own, ...more] = readdirSync(parent)
    if (own === undefined || more.length > 0) throw new Error('not one folder')
    return join(parent, own)
  }
  const crash = (): void => {
    addon = null
  }

  /** Opens a stream so that the folder in use exists, and ends it. */
  const useFolder = async (provider: IMediaTranscodeProvider): Promise<void> => {
    await provider.start(START)
  }
  const START: Parameters<IMediaTranscodeProvider['start']>[0] = {
    ...{ itemId: 'm', userId: 'ann', clientId: 'phone' },
    plan: {
      ...{ videoStream: 0, videoCodec: 'h264', audioStream: null, convertSound: false },
      ...{ segmentStartsSec: [0, 6], durationSec: 12, startSec: 0, size: 5, mtimeMs: 1 },
      cause: 'container',
    },
  }

  it('empties its own folders before it serves, and nothing else in the chosen one', async () => {
    const first = await boot()
    await choose(chosen)
    await useFolder(first.provider)
    const own = ownIn(chosen)
    crash()

    const left = [leave(join(dataDir, 'sessions')), leave(own)]
    const neighbour = leave(join(chosen, 'dominevo-conversion', 'another-hub'))
    const atServe: boolean[] = []
    world.onServe = () => atServe.push(...left.map((path) => existsSync(path)))
    await boot()
    expect(atServe).toEqual([false, false])
    expect(existsSync(neighbour)).toBe(true)
    expect(readFileSync(join(chosen, 'holiday.mkv'), 'utf8')).toBe('mine')
  })

  it('empties the folder chosen before, when it stopped badly after the choice changed', async () => {
    const { provider } = await boot()
    await choose(chosen)
    await useFolder(provider)
    const before = leave(ownIn(chosen))
    const elsewhere = join(root, 'elsewhere')
    mkdirSync(elsewhere)
    await choose(elsewhere)
    expect(existsSync(before)).toBe(true)
    crash()
    await boot()
    expect(existsSync(before)).toBe(false)
    expect(existsSync(join(chosen, 'holiday.mkv'))).toBe(true)
  })

  it('refuses a folder that is not a full path, and keeps the one it had', async () => {
    await boot()
    await choose(chosen)
    await expect(choose('films/tmp')).rejects.toThrow('must be a full path')
    expect(world.store['tempFolder']).toBe(chosen)
    await choose('')
    expect(world.store['tempFolder']).toBe('')
  })

  it('a shutdown ends the streams and their children', async () => {
    const pidFile = join(root, 'pid')
    world.ffmpegPath = join(root, 'ffmpeg.sh')
    writeFileSync(world.ffmpegPath, `#!/bin/sh\necho $$ > '${pidFile}'\nexec sleep 60\n`)
    chmodSync(world.ffmpegPath, 0o755)
    const { provider, logger } = await boot()
    expect(await provider.start(START)).toMatchObject({ ok: true })
    await until(() => existsSync(pidFile) && readFileSync(pidFile, 'utf8') !== '', 'a child runs')
    const pid = Number(readFileSync(pidFile, 'utf8'))
    expect(alive(pid)).toBe(true)

    await addon?.shutdown()
    addon = null
    try {
      expect(alive(pid)).toBe(false)
      expect(
        logger.lines.filter((line) => line.message === 'conversion ended').map((l) => l.meta),
      ).toMatchObject([{ reason: 'shutdown' }])
      expect(await provider.start(START)).toMatchObject({ ok: false })
    } finally {
      if (alive(pid)) process.kill(pid, 'SIGKILL')
    }
  })
})
