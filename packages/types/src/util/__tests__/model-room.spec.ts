import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import * as path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { readNodePin } from '../../cap-call-context.js'
import {
  createModelRoom,
  createModelRooms,
  DEFAULT_MODELS_KEEP_FREE_BYTES,
  type DiskSpace,
  isKeepFreeBytes,
  isModelFolderFullError,
  ModelFolderFullError,
  type ModelRoomsDeps,
  type ModelsLocationRow,
  type ModelUse,
  readModelsDisk,
  roomBeforeWrite,
} from '../model-room.js'

const GIB = 1024 ** 3
const disk = (freeBytes: number): DiskSpace => ({ freeBytes, totalBytes: 100 * GIB })

function room(use: ModelUse, free: DiskSpace | null, limit = 5 * GIB) {
  const warn = vi.fn()
  const made = createModelRoom(
    {
      nodeId: 'garage',
      logger: { warn },
      disk: async () => free,
      keepFreeBytes: async () => limit,
    },
    use,
    'detector-a',
  )
  return { ...made, warn }
}

describe('the room of the models folder', () => {
  it('refuses what would leave less than the limit, and takes what leaves exactly it', async () => {
    const { ensure } = room('requested', disk(6 * GIB))
    await expect(ensure(GIB)).resolves.toBeUndefined()
    const refusal = await ensure(GIB + 1).catch((err: unknown) => err)
    expect(refusal).toBeInstanceOf(ModelFolderFullError)
    expect(refusal).toMatchObject({
      nodeId: 'garage',
      needBytes: GIB + 1,
      keepFreeBytes: 5 * GIB,
      freeBytes: 6 * GIB,
    })
    expect(String(refusal)).toMatch(/detector-a on node garage/)
  })

  it('names a small need in MB, never as nothing', async () => {
    const { ensure } = room('requested', disk(5 * GIB))
    await expect(ensure(2 * 1024 ** 2)).rejects.toThrow(
      /it needs 2\.0 MB, 5\.0 GB must stay free and 5\.0 GB is free/,
    )
    await expect(ensure(10)).rejects.toThrow(/it needs 0\.1 MB/)
  })

  it('lets a model in use go below the limit down to 1 GB, and says so once', async () => {
    const { ensure, warn } = room('running', disk(2 * GIB))
    await ensure(GIB / 2)
    await ensure(GIB / 4)
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.calls[0]?.[1]).toMatchObject({
      meta: { nodeId: 'garage', model: 'detector-a', limitBytes: 5 * GIB, keepFreeBytes: GIB },
    })
    await expect(ensure(GIB + 1)).rejects.toMatchObject({ keepFreeBytes: GIB })
  })

  it('a limit below 1 GB is the limit for a model in use too', async () => {
    await expect(room('running', disk(GIB), 0).ensure(GIB)).resolves.toBeUndefined()
  })

  it('refuses nothing on a disk it cannot read', async () => {
    await expect(room('requested', null).ensure(1000 * GIB)).resolves.toBeUndefined()
    const warn = vi.fn()
    expect(await readModelsDisk('/dev/null/models', 'garage', { warn })).toBeNull()
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('reads the disk of the folder, which it makes', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'model-room-'))
    try {
      const read = await readModelsDisk(path.join(dir, 'models'), 'garage', { warn: vi.fn() })
      expect(read?.freeBytes).toBeGreaterThan(0)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('names its error across two copies of this module', () => {
    const foreign = new Error('no room')
    foreign.name = 'ModelFolderFullError'
    expect(isModelFolderFullError(foreign)).toBe(true)
    expect(isModelFolderFullError(new Error('no room'))).toBe(false)
  })

  it('asks for what is left of a file, at the start and at each step', async () => {
    const asked: number[] = []
    const ask = { ensure: async (bytes: number) => void asked.push(bytes) }
    const guard = roomBeforeWrite(ask, 100, 10)
    await guard(0, null)
    await guard(5, null)
    await guard(12, null)
    await guard(30, 80)
    expect(asked).toEqual([100, 88, 50])
  })

  it('takes only a finite figure of zero or more as a limit another process sent', () => {
    expect([0, 1.5, 5 * GIB].every(isKeepFreeBytes)).toBe(true)
    expect(
      [-1, Number.NaN, Number.POSITIVE_INFINITY, '5', null, undefined].some(isKeepFreeBytes),
    ).toBe(false)
  })
})

describe('the limit of a node', () => {
  const row = (nodeId: string, minFreeGb: unknown): ModelsLocationRow => ({
    nodeId,
    config: { minFreeGb },
  })
  function rooms(locations: ModelRoomsDeps['locations'], over: Partial<ModelRoomsDeps> = {}) {
    const warn = vi.fn()
    return {
      warn,
      ...createModelRooms({
        modelsDir: '/models',
        nodeId: 'garage/detection',
        logger: { warn },
        locations,
        disk: async () => disk(10 * GIB),
        ...over,
      }),
    }
  }

  it('is the row of this node, asked of the hub', async () => {
    const pins: unknown[] = []
    const { keepFreeBytes, of } = rooms(async (options) => {
      pins.push(readNodePin(options.context))
      return [row('hub', 1), row('garage', 9.5)]
    })
    expect(await keepFreeBytes()).toBe(9.5 * GIB)
    await expect(of('requested', 'm').ensure(GIB)).rejects.toMatchObject({
      keepFreeBytes: 9.5 * GIB,
    })
    expect(pins).toEqual(['hub'])
  })

  it('is the default with no row, or with one nobody can use', async () => {
    expect(await rooms(async () => []).keepFreeBytes()).toBe(DEFAULT_MODELS_KEEP_FREE_BYTES)
    expect(await rooms(async () => [row('garage', 'much')]).keepFreeBytes()).toBe(
      DEFAULT_MODELS_KEEP_FREE_BYTES,
    )
  })

  it('says once that the hub has no row for this node, and again only after it had one', async () => {
    let now = 0
    let rows: readonly ModelsLocationRow[] = [row('hub', 1)]
    const { keepFreeBytes, warn } = rooms(async () => rows, { now: () => now })
    const askLater = async () => {
      now += 60_000
      return keepFreeBytes()
    }
    expect(await askLater()).toBe(DEFAULT_MODELS_KEEP_FREE_BYTES)
    await askLater()
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('no row'), {
      meta: { nodeId: 'garage', usedBytes: DEFAULT_MODELS_KEEP_FREE_BYTES },
    })
    rows = [row('garage', 20)]
    await askLater()
    rows = []
    expect(await askLater()).toBe(20 * GIB)
    await askLater()
    expect(warn).toHaveBeenCalledTimes(2)
    expect(warn).toHaveBeenLastCalledWith(expect.any(String), {
      meta: { nodeId: 'garage', usedBytes: 20 * GIB },
    })
  })

  it('stays the last one known while the hub does not answer, and follows it after', async () => {
    let now = 0
    let answer: () => Promise<readonly ModelsLocationRow[]> = async () => [row('garage', 20)]
    const { keepFreeBytes, warn } = rooms(() => answer(), { now: () => now })
    expect(await keepFreeBytes()).toBe(20 * GIB)
    now += 60_000
    answer = () => {
      throw new Error('offline')
    }
    expect(await keepFreeBytes()).toBe(20 * GIB)
    expect(warn).toHaveBeenCalledTimes(1)
    now += 60_000
    answer = async () => [row('garage', 30)]
    expect(await keepFreeBytes()).toBe(30 * GIB)
  })

  it('does not hold a download on a hub that never answers', async () => {
    const { keepFreeBytes } = rooms(() => new Promise(() => {}), { limitWaitMs: 5 })
    expect(await keepFreeBytes()).toBe(DEFAULT_MODELS_KEEP_FREE_BYTES)
  })

  it('waits once for a silent hub, then asks again only after a while', async () => {
    let now = 0
    const answers: ((rows: readonly ModelsLocationRow[]) => void)[] = []
    const { keepFreeBytes, warn } = rooms(
      () => new Promise((resolve) => void answers.push(resolve)),
      { limitWaitMs: 5, now: () => now },
    )
    // Two downloads at once share the one wait.
    await Promise.all([keepFreeBytes(), keepFreeBytes()])
    expect(answers).toHaveLength(1)
    expect(warn).toHaveBeenCalledTimes(1)
    const waits = vi.spyOn(globalThis, 'setTimeout')
    expect(await keepFreeBytes()).toBe(DEFAULT_MODELS_KEEP_FREE_BYTES)
    expect(waits).not.toHaveBeenCalled()
    waits.mockRestore()
    // The call that never ended does not stop the next one.
    now += 60_000
    await keepFreeBytes()
    expect(answers).toHaveLength(2)
    // An answer that comes late is still the limit; an older one does not replace it.
    answers[1]?.([row('garage', 30)])
    await Promise.resolve()
    answers[0]?.([row('garage', 20)])
    await Promise.resolve()
    expect(await keepFreeBytes()).toBe(30 * GIB)
  })
})
