import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type AddonContext, type IMediaTranscodeProvider, nodePin } from '@dominevo/types'
import {
  DETECTION_IN_A_ROW as IN_A_ROW,
  DETECTION_READ_EVERY_MS as READ_EVERY_MS,
} from '@dominevo/types/node'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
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
    const old = join(folder, randomUUID())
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

  const hubIdOf = (): string => {
    const { places } = world.store
    if (typeof places !== 'object' || places === null || !('hubId' in places))
      throw new Error('no id')
    return String(places.hubId)
  }

  // Everything named here is inside this spec's own temporary folder: if the check breaks, that is
  // all it can delete. What is not a full path is judged where nothing is deleted (settings spec).
  it('deletes nothing but its own files, whatever the stored list names', async () => {
    await boot()
    crash()
    const hubId = hubIdOf()
    const films = join(root, 'films')
    mkdirSync(join(films, 'a'), { recursive: true })
    writeFileSync(join(films, 'a', 'a.mkv'), 'film')
    // Where a link or a foreign file makes the place not ours, though its name is right.
    const target = leave(join(root, 'target', hubId))
    const viaParent = join(root, 'link-parent')
    mkdirSync(viaParent)
    symlinkSync(join(root, 'target'), join(viaParent, 'dominevo-conversion'))
    const viaId = join(root, 'link-id')
    mkdirSync(join(viaId, 'dominevo-conversion'), { recursive: true })
    symlinkSync(join(root, 'target', hubId), join(viaId, 'dominevo-conversion', hubId))
    const beside = join(root, 'beside')
    const besideOld = leave(join(beside, 'dominevo-conversion', hubId))
    writeFileSync(join(besideOld, '..', 'a.mkv'), 'film')
    const inside = join(root, 'inside')
    const insideOld = leave(join(inside, 'dominevo-conversion', hubId))
    writeFileSync(join(insideOld, 'a.mkv'), 'film')
    const ours = leave(join(chosen, 'dominevo-conversion', hubId))

    const refused = [viaParent, viaId, beside, inside]
    const list = [films, `${films}/a/..`, `${root}/films/../films/a`, ...refused, chosen]
    world.store = { ...world.store, places: { hubId, dataDir, chosen: list } }
    const { logger } = await boot()
    expect(readFileSync(join(films, 'a', 'a.mkv'), 'utf8')).toBe('film')
    for (const kept of [target, besideOld, insideOld])
      expect(readFileSync(join(kept, 's1.m4s'), 'utf8')).toBe('left')
    expect(existsSync(ours)).toBe(false)
    expect(
      logger.lines
        .filter((line) => line.message.includes('left alone'))
        .map((line) => line.meta['dir']),
    ).toEqual(refused.map((dir) => join(dir, 'dominevo-conversion', hubId)))
  })

  it.each([
    [
      'a whole copy of its data folder',
      () => {
        const copy = join(root, 'data-2')
        cpSync(dataDir, copy, { recursive: true })
        world = { ...world, dataDir: copy }
      },
    ],
    // In a container every hub has the same path: the mark, in no backup, tells them apart.
    [
      'a new data folder of the same name',
      () => rmSync(join(dataDir, 'identity'), { recursive: true }),
    ],
  ])('a hub restored in %s leaves the first hub its files, and has an id of its own', async (_w, restore) => {
    await boot()
    await choose(chosen)
    const first = hubIdOf()
    const live = leave(join(chosen, 'dominevo-conversion', first))
    crash()
    restore()
    mkdirSync(world.dataDir, { recursive: true })
    await boot()
    expect(existsSync(live)).toBe(true)
    const second = hubIdOf()
    expect(second).not.toBe(first)
    crash()
    await boot()
    expect(hubIdOf()).toBe(second)
  })

  it('refuses a folder that is not a full path, and keeps the one it had', async () => {
    await boot()
    await choose(chosen)
    await expect(choose('films/tmp')).rejects.toThrow('must be a full path')
    expect(world.store['tempFolder']).toBe(chosen)
    await choose('')
    expect(world.store['tempFolder']).toBe('')
  })

  const childThatStays = (): void => {
    world.ffmpegPath = join(root, 'stays.sh')
    writeFileSync(world.ffmpegPath, '#!/bin/sh\nexec sleep 60\n')
    chmodSync(world.ffmpegPath, 0o755)
  }

  it('says how many smaller pictures it makes at once: never more than it converts, and none at 0', async () => {
    const { provider } = await boot()
    expect(await provider.limits({})).toEqual({ maxEncodes: 2 })
    await addon?.updateScopedSettings('cluster', SETTINGS_CAP, { maxConversions: 1 })
    expect(await provider.limits({})).toEqual({ maxEncodes: 1 })
    await addon?.updateScopedSettings('cluster', SETTINGS_CAP, { maxEncodes: 0 })
    expect(await provider.limits({})).toEqual({ maxEncodes: 0 })
  })

  it('takes two conversions at once unless told otherwise, and refuses a number it cannot follow', async () => {
    childThatStays()
    const { provider } = await boot()
    const start = (userId: string) => provider.start({ ...START, userId })
    expect(await start('ann')).toMatchObject({ ok: true })
    expect(await start('bob')).toMatchObject({ ok: true })
    expect(await start('cid')).toMatchObject({ ok: false, slots: { used: 2, limit: 2 } })
    const set = (maxConversions: unknown) =>
      addon?.updateScopedSettings('cluster', SETTINGS_CAP, { maxConversions })
    for (const wrong of [0, 9, 1.5, '3', null])
      await expect(set(wrong)).rejects.toThrow('from 1 to 8')
    await set(3)
    expect(await start('cid')).toMatchObject({ ok: true })
  })

  it('watches the detection of its own node, and gives way to it', async () => {
    childThatStays()
    const asked: unknown[] = []
    let inferenceMs = 50
    const inference = { answered: 0, answeredMs: 0, unanswered: 0, shed: 0, superseded: 0 }
    world.detection = async (options) => {
      asked.push(options)
      inference.answered += 50
      inference.answeredMs += 50 * inferenceMs
      return [{ deviceId: 7, phase: 'active', droppedFrames: 0, inference: { ...inference } }]
    }
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
    try {
      const { provider } = await boot()
      await until(() => asked.length === 1, 'it reads at once')
      expect(asked[0]).toEqual(nodePin('hub'))
      await vi.advanceTimersByTimeAsync(READ_EVERY_MS)
      const first = await provider.start(START)
      if (!first.ok) throw new Error('refused')
      await vi.advanceTimersByTimeAsync(READ_EVERY_MS)
      inferenceMs = 90
      const slowReadings = async (): Promise<void> => {
        for (let i = 0; i < IN_A_ROW; i += 1) {
          await vi.advanceTimersByTimeAsync(READ_EVERY_MS)
          await provider.renew({ streamId: first.streamId, userId: 'ann' })
        }
      }
      await slowReadings()
      const bob = { ...START, userId: 'bob' }
      expect(await provider.start(bob)).toMatchObject({ ok: false, reason: 'detection-busy' })
      await slowReadings()
      expect(await provider.renew({ streamId: first.streamId, userId: 'ann' })).toMatchObject({
        endReason: 'detection-busy',
      })
      expect(vi.getTimerCount()).toBeGreaterThan(0)
      await addon?.shutdown()
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it('frames the runner skipped for motion are not lost detection', async () => {
    childThatStays()
    let droppedFrames = 0
    let more = 0
    const inference = { answered: 0, answeredMs: 0, unanswered: 0, shed: 0, superseded: 0 }
    world.detection = async () => {
      inference.answered += 50
      inference.answeredMs += 2_500
      droppedFrames += more
      return [{ deviceId: 7, phase: 'active', droppedFrames, inference: { ...inference } }]
    }
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
    try {
      const { provider } = await boot()
      await vi.advanceTimersByTimeAsync(READ_EVERY_MS)
      const first = await provider.start(START)
      if (!first.ok) throw new Error('refused')
      more = 200
      for (let i = 0; i < IN_A_ROW + 2; i += 1) {
        await vi.advanceTimersByTimeAsync(READ_EVERY_MS)
        await provider.renew({ streamId: first.streamId, userId: 'ann' })
      }
      expect(await provider.start({ ...START, userId: 'bob' })).toMatchObject({ ok: true })
    } finally {
      vi.useRealTimers()
    }
  })

  it('a pipeline that does not count its inferences leaves no guard, and the log says why', async () => {
    world.detection = async () => [{ deviceId: 7, phase: 'active', droppedFrames: 0 }]
    const { logger } = await boot()
    await until(() => logger.lines.some((line) => line.meta['error'] !== undefined), 'it says so')
    expect(JSON.stringify(logger.lines)).toContain('too old to report its inferences')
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

  const COPY: Parameters<IMediaTranscodeProvider['makeOffline']>[0] = {
    jobId: 'a'.repeat(32),
    itemId: 'm',
    userIds: ['ann'],
    plan: {
      video: { stream: 0, codec: 'h264', audio: [] },
      subtitles: [],
      durationSec: 12,
      size: 5,
      mtimeMs: 1,
    },
  }
  /** A child that stays; the one making an offline copy says its pid. */
  const offlineChildSaysItsPid = (): (() => number | null) => {
    const pidFile = join(root, 'offline-pid')
    world.ffmpegPath = join(root, 'ffmpeg.sh')
    writeFileSync(
      world.ffmpegPath,
      `#!/bin/sh\ncase "$*" in */offline/*) echo $$ > '${pidFile}';; esac\nexec sleep 60\n`,
    )
    chmodSync(world.ffmpegPath, 0o755)
    return () => {
      const text = existsSync(pidFile) ? readFileSync(pidFile, 'utf8').trim() : ''
      return text === '' ? null : Number(text)
    }
  }
  const stopped = (pid: number): boolean =>
    execFileSync('ps', ['-o', 'state=', '-p', String(pid)], { encoding: 'utf8' }).startsWith('T')

  it('converts films when the offline copies cannot start, and says why they are unavailable', async () => {
    childThatStays()
    writeFileSync(join(dataDir, 'offline'), 'not a folder')
    const { provider, logger } = await boot()
    expect(await provider.start(START)).toMatchObject({ ok: true })
    await expect(provider.makeOffline(COPY)).rejects.toThrow('offline copies are unavailable')
    expect(logger.lines.filter((line) => line.level === 'error').map((line) => line.meta)).toEqual(
      expect.arrayContaining([{ reason: expect.any(String) }]),
    )
  })

  it('skips and says a job folder it cannot read', async () => {
    childThatStays()
    const odd = join(dataDir, 'offline', 'b'.repeat(32))
    mkdirSync(join(odd, 'job.json'), { recursive: true })
    const { provider, logger } = await boot()
    expect(await provider.offlineJobs({ jobIds: ['b'.repeat(32)] })).toEqual([])
    expect(existsSync(odd)).toBe(true)
    expect(logger.lines.some((line) => line.message.includes('skipped'))).toBe(true)
  })

  it('makes no offline copy while a film is watched', async () => {
    const pid = offlineChildSaysItsPid()
    const { provider } = await boot()
    const film = await provider.start(START)
    if (!film.ok) throw new Error('refused')
    await provider.makeOffline(COPY)
    await new Promise((resolve) => setTimeout(resolve, 2_500))
    expect(pid()).toBeNull()
    await provider.close({ streamId: film.streamId, userId: 'ann' })
    await until(() => pid() !== null, 'the copy starts when the film ends')
  })

  it('holds the offline child when detection is slow, and refuses no film for it', async () => {
    const pid = offlineChildSaysItsPid()
    let inferenceMs = 50
    const inference = { answered: 0, answeredMs: 0, unanswered: 0, shed: 0, superseded: 0 }
    world.detection = async () => {
      inference.answered += 50
      inference.answeredMs += 50 * inferenceMs
      return [{ deviceId: 7, phase: 'active', droppedFrames: 0, inference: { ...inference } }]
    }
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
    try {
      const { provider } = await boot()
      await vi.advanceTimersByTimeAsync(READ_EVERY_MS)
      await provider.makeOffline(COPY)
      await vi.advanceTimersByTimeAsync(2_000)
      await until(() => pid() !== null, 'the copy is being made')
      await vi.advanceTimersByTimeAsync(READ_EVERY_MS)
      inferenceMs = 90
      for (let i = 0; i < IN_A_ROW; i += 1) await vi.advanceTimersByTimeAsync(READ_EVERY_MS)
      await vi.advanceTimersByTimeAsync(2_000)
      await until(() => stopped(pid() ?? 0), 'the offline child is held')
      expect(await provider.start(START)).toMatchObject({ ok: true })
    } finally {
      vi.useRealTimers()
    }
  })

  // The converter shares its process with the library: a start that threw would end it for both.
  it.each([
    [
      'the binary cannot be had',
      'binary',
      (fault: string | undefined): void => {
        world.ffmpegFault = fault
      },
    ],
    [
      'the address of its streams cannot be served',
      'stream-plane',
      (fault: string | undefined): void => {
        world.serveFault = fault
      },
    ],
  ])('starts when %s, says why, refuses a film with the reason, and converts once it is mended', async (_what, step, setFault) => {
    const served: number[] = []
    world.onServe = () => served.push(1)
    setFault('no way through')
    const { provider, logger } = await boot()

    const said = logger.lines.filter((line) => line.level === 'error')
    expect(said.map((line) => line.meta)).toEqual([{ step, error: 'no way through' }])
    expect(said[0]?.message).toContain('degraded')
    expect(logger.lines.some((line) => line.message === 'media-transcode initialized')).toBe(false)
    expect(served).toEqual([])
    await expect(provider.start(START)).rejects.toThrow(`not ready (${step}): no way through`)
    expect(await provider.renew({ streamId: 's', userId: 'ann' })).toEqual({
      state: 'ended',
      endReason: null,
      waitingFor: null,
    })

    setFault(undefined)
    const started = await provider.start(START)
    expect(started.ok).toBe(true)
    expect(served).toEqual([1])
    expect(logger.lines.some((line) => line.message === 'media-transcode is ready again')).toBe(
      true,
    )
  })
})
