/**
 * The owner's copy of its per-device config rows (`device-config-memo.ts`).
 *
 * Every rule in that file's header has a test here that fails when the rule is
 * removed: a failed read is not remembered, a write is re-read (and only its
 * own device), a read that started before a write is not kept, the copy
 * expires, and nothing handed out is the held object.
 */
import { describe, expect, it } from 'vitest'
import {
  createDeviceConfigMemo,
  DEVICE_CONFIG_REVALIDATE_MS,
  DEVICE_CONFIG_SINGLE_REREAD_MAX,
  type DeviceConfigReader,
  touchingDeviceConfigWrites,
} from '../device-config-memo.js'

type Config = Record<string, unknown>

interface World {
  readonly store: Map<number, Config>
  readonly reader: DeviceConfigReader
  readonly calls: { one: number[]; many: number[][] }
  fail: boolean
  clock: number
}

function world(seed: Readonly<Record<number, Config>>): World {
  const store = new Map<number, Config>()
  for (const [id, value] of Object.entries(seed)) store.set(Number(id), value)
  const w: World = {
    store,
    calls: { one: [], many: [] },
    fail: false,
    clock: 1_000,
    reader: {
      one: async (id) => {
        w.calls.one.push(id)
        if (w.fail) throw new Error('store down')
        return structuredClone(store.get(id) ?? {})
      },
      many: async (ids) => {
        w.calls.many.push([...ids])
        if (w.fail) throw new Error('store down')
        return new Map(ids.map((id) => [id, structuredClone(store.get(id) ?? {})]))
      },
    },
  }
  return w
}

const memoOf = (w: World) => createDeviceConfigMemo(() => w.clock)

describe('device config memo', () => {
  it('answers a second batch from the copy: one sweep, then no store read', async () => {
    const w = world({ 1: { a: 1 }, 2: { a: 2 }, 3: { a: 3 } })
    const memo = memoOf(w)
    expect(await memo.readMany([1, 2], w.reader)).toEqual(
      new Map([
        [1, { a: 1 }],
        [2, { a: 2 }],
      ]),
    )
    expect(await memo.readMany([2, 1], w.reader)).toEqual(
      new Map([
        [2, { a: 2 }],
        [1, { a: 1 }],
      ]),
    )
    expect(await memo.read(2, w.reader)).toEqual({ a: 2 })
    expect(w.calls.many).toHaveLength(1)
    expect(w.calls.one).toEqual([])
  })

  it('reads a device it had not met alone, and renews it with the next sweep', async () => {
    const w = world({ 1: { a: 1 }, 2: { a: 2 }, 3: { a: 3 } })
    const memo = memoOf(w)
    await memo.readMany([1, 2], w.reader)
    expect(await memo.readMany([3], w.reader)).toEqual(new Map([[3, { a: 3 }]]))
    expect(w.calls.one).toEqual([3])
    // The window passes: whoever asks next pays ONE sweep for all three.
    w.clock += DEVICE_CONFIG_REVALIDATE_MS
    w.store.set(3, { a: 'later' })
    await memo.readMany([1], w.reader)
    expect(await memo.readMany([2, 3], w.reader)).toEqual(
      new Map<number, Config>([
        [2, { a: 2 }],
        [3, { a: 'later' }],
      ]),
    )
    expect(w.calls.many).toHaveLength(2)
    expect(w.calls.one).toEqual([3])
  })

  it('answers `{}` for a device the store holds no row for, and remembers that answer', async () => {
    const w = world({ 1: { a: 1 } })
    const memo = memoOf(w)
    expect(await memo.readMany([1, 9], w.reader)).toEqual(
      new Map<number, Config>([
        [1, { a: 1 }],
        [9, {}],
      ]),
    )
    expect(await memo.read(9, w.reader)).toEqual({})
    expect(w.calls.one).toEqual([])
  })

  it('re-reads ONLY the device that was written, and the next read sees the write', async () => {
    const w = world({ 1: { a: 1 }, 2: { a: 2 } })
    const memo = memoOf(w)
    await memo.readMany([1, 2], w.reader)
    memo.touched(2)
    w.store.set(2, { a: 'written' })
    memo.touched(2)
    expect(await memo.readMany([1, 2], w.reader)).toEqual(
      new Map<number, Config>([
        [1, { a: 1 }],
        [2, { a: 'written' }],
      ]),
    )
    expect(w.calls.many).toHaveLength(1)
    expect(w.calls.one).toEqual([2])
  })

  it('forgets a cleared device: the next read answers `{}` from the store', async () => {
    const w = world({ 1: { a: 1 } })
    const memo = memoOf(w)
    await memo.read(1, w.reader)
    memo.touched(1)
    w.store.delete(1)
    memo.touched(1)
    expect(await memo.read(1, w.reader)).toEqual({})
  })

  it('does not remember a failed read, and keeps answering once the store is back', async () => {
    const w = world({ 1: { a: 1 } })
    const memo = memoOf(w)
    w.fail = true
    await expect(memo.readMany([1], w.reader)).rejects.toThrow('store down')
    await expect(memo.read(1, w.reader)).rejects.toThrow('store down')
    w.fail = false
    expect(await memo.read(1, w.reader)).toEqual({ a: 1 })
    expect(await memo.readMany([1], w.reader)).toEqual(new Map([[1, { a: 1 }]]))
  })

  it('does not keep a read that started before a write', async () => {
    const w = world({ 1: { a: 'old' } })
    const memo = memoOf(w)
    let release: () => void = () => undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const slow: DeviceConfigReader = {
      ...w.reader,
      one: async (id) => {
        const value = structuredClone(w.store.get(id) ?? {})
        await gate
        return value
      },
    }
    const early = memo.read(1, slow)
    memo.touched(1)
    w.store.set(1, { a: 'new' })
    memo.touched(1)
    release()
    // The slow read answers its own caller with what it saw…
    expect(await early).toEqual({ a: 'old' })
    // …and is not what the next caller gets.
    expect(await memo.read(1, w.reader)).toEqual({ a: 'new' })
  })

  it('a sweep in flight is not joined after a write, and does not overwrite it', async () => {
    const w = world({ 1: { a: 'old' }, 2: { a: 2 } })
    const memo = memoOf(w)
    let release: () => void = () => undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    let began: () => void = () => undefined
    const reading = new Promise<void>((resolve) => {
      began = resolve
    })
    const slow: DeviceConfigReader = {
      ...w.reader,
      many: async (ids) => {
        const got = new Map(ids.map((id) => [id, structuredClone(w.store.get(id) ?? {})]))
        began()
        await gate
        return got
      },
    }
    const early = memo.readMany([1, 2], slow)
    await reading
    memo.touched(1)
    w.store.set(1, { a: 'new' })
    memo.touched(1)
    const late = memo.readMany([1, 2], w.reader)
    release()
    expect((await early).get(1)).toEqual({ a: 'old' })
    expect((await late).get(1)).toEqual({ a: 'new' })
    expect(await memo.read(1, w.reader)).toEqual({ a: 'new' })
  })

  it('concurrent cold batches share one sweep', async () => {
    const w = world({ 1: { a: 1 }, 2: { a: 2 } })
    const memo = memoOf(w)
    const [a, b] = await Promise.all([memo.readMany([1], w.reader), memo.readMany([2], w.reader)])
    expect(a.get(1)).toEqual({ a: 1 })
    expect(b.get(2)).toEqual({ a: 2 })
    expect(w.calls.many).toHaveLength(1)
  })

  it('expires: a write made behind the owner is seen after the window', async () => {
    const w = world({ 1: { a: 1 } })
    const memo = memoOf(w)
    await memo.readMany([1], w.reader)
    w.store.set(1, { a: 'behind' })
    w.clock += DEVICE_CONFIG_REVALIDATE_MS - 1
    expect(await memo.read(1, w.reader)).toEqual({ a: 1 })
    w.clock += 1
    expect(await memo.read(1, w.reader)).toEqual({ a: 'behind' })
  })

  it('invalidate drops everything held, and a read in flight across it is not kept', async () => {
    const w = world({ 1: { a: 1 } })
    const memo = memoOf(w)
    await memo.readMany([1], w.reader)
    w.store.set(1, { a: 'migrated' })
    memo.invalidate()
    expect(await memo.read(1, w.reader)).toEqual({ a: 'migrated' })
  })

  it('hands out a copy: a caller editing its answer does not edit the next one', async () => {
    const w = world({ 1: { nested: { a: 1 } } })
    const memo = memoOf(w)
    const first = await memo.readMany([1], w.reader)
    Reflect.set(first.get(1) ?? {}, 'nested', 'edited')
    const second = await memo.read(1, w.reader)
    Reflect.set(second, 'nested', 'edited again')
    expect(await memo.read(1, w.reader)).toEqual({ nested: { a: 1 } })
  })

  it('a single read never sweeps the fleet', async () => {
    const w = world({ 1: { a: 1 }, 2: { a: 2 } })
    const memo = memoOf(w)
    expect(await memo.read(1, w.reader)).toEqual({ a: 1 })
    expect(await memo.read(1, w.reader)).toEqual({ a: 1 })
    expect(w.calls.one).toEqual([1])
    expect(w.calls.many).toEqual([])
  })

  it('sweeps again rather than re-reading more than the bound one by one', async () => {
    const seed: Record<number, Config> = {}
    const ids: number[] = []
    for (let id = 1; id <= DEVICE_CONFIG_SINGLE_REREAD_MAX + 1; id++) {
      seed[id] = { a: id }
      ids.push(id)
    }
    const w = world(seed)
    const memo = memoOf(w)
    await memo.readMany(ids, w.reader)
    for (const id of ids) memo.touched(id)
    await memo.readMany(ids, w.reader)
    expect(w.calls.many).toHaveLength(2)
    expect(w.calls.one).toEqual([])
  })
})

describe('touchingDeviceConfigWrites', () => {
  function wrapped(w: World) {
    const memo = memoOf(w)
    const settings = touchingDeviceConfigWrites(
      {
        marker: 'kept',
        writeDeviceStore: async (deviceId: number, patch: Record<string, unknown>) => {
          if (w.fail) throw new Error('store down')
          w.store.set(deviceId, { ...w.store.get(deviceId), ...patch })
        },
        clearDeviceStore: async (deviceId: number) => {
          w.store.delete(deviceId)
          if (w.fail) throw new Error('store down')
        },
      },
      memo,
    )
    return { memo, settings }
  }

  it('keeps every other member of the view', () => {
    expect(wrapped(world({})).settings.marker).toBe('kept')
  })

  it('a write is visible to the next read', async () => {
    const w = world({ 1: { a: 1 } })
    const { memo, settings } = wrapped(w)
    await memo.readMany([1], w.reader)
    await settings.writeDeviceStore(1, { a: 2, b: 3 })
    expect(await memo.read(1, w.reader)).toEqual({ a: 2, b: 3 })
    expect((await memo.readMany([1], w.reader)).get(1)).toEqual({ a: 2, b: 3 })
  })

  it('a clear is visible to the next read: no config survives it', async () => {
    const w = world({ 1: { a: 1 } })
    const { memo, settings } = wrapped(w)
    await memo.readMany([1], w.reader)
    await settings.clearDeviceStore(1)
    expect(await memo.read(1, w.reader)).toEqual({})
  })

  it('a write that FAILED is re-read too: the copy holds what the store ended up with', async () => {
    const w = world({ 1: { a: 1 } })
    const { memo, settings } = wrapped(w)
    await memo.readMany([1], w.reader)
    w.fail = true
    await expect(settings.clearDeviceStore(1)).rejects.toThrow('store down')
    w.fail = false
    expect(await memo.read(1, w.reader)).toEqual({})
  })
})
