/**
 * The owner's in-memory copy of the `deviceBindings` record — the rules that
 * make it safe to answer `getBindings` from memory.
 */
import { describe, expect, it } from 'vitest'
import { BINDINGS_STORE_REVALIDATE_MS, createBindingsStoreMemo } from '../bindings-store-memo.js'
import type { DeviceBindingsStore } from '../device-meta-types.js'

function storeWith(wrapperAddonId: string | null): DeviceBindingsStore {
  return { deviceBindings: { '1': { snapshot: { wrapperAddonId } } } }
}

interface Deferred {
  readonly promise: Promise<DeviceBindingsStore>
  resolve(value: DeviceBindingsStore): void
  reject(err: Error): void
}

function deferred(): Deferred {
  let resolve: (value: DeviceBindingsStore) => void = () => {}
  let reject: (err: Error) => void = () => {}
  const promise = new Promise<DeviceBindingsStore>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

describe('bindings store memo', () => {
  it('keeps its own copy of a written record: the writer editing its object afterwards changes nothing', async () => {
    const memo = createBindingsStoreMemo(() => 0)
    const mine = storeWith('a')
    memo.written(mine)
    // A read-modify-write path goes on editing the object it just handed over.
    mine.deviceBindings['1'] = { snapshot: { wrapperAddonId: 'edited-after' } }
    const held = await memo.read(async () => {
      throw new Error('the held record must answer')
    })
    expect(held).toEqual(storeWith('a'))
  })

  it('asks the store once for any number of reads inside the window', async () => {
    let loads = 0
    const memo = createBindingsStoreMemo(() => 0)
    const load = async (): Promise<DeviceBindingsStore> => {
      loads += 1
      return storeWith('a')
    }
    for (let i = 0; i < 50; i += 1) expect(await memo.read(load)).toEqual(storeWith('a'))
    expect(loads).toBe(1)
  })

  it('concurrent cold readers share one read', async () => {
    let loads = 0
    const gate = deferred()
    const memo = createBindingsStoreMemo(() => 0)
    const load = (): Promise<DeviceBindingsStore> => {
      loads += 1
      return gate.promise
    }
    const all = Promise.all([memo.read(load), memo.read(load), memo.read(load)])
    gate.resolve(storeWith('a'))
    expect(await all).toEqual([storeWith('a'), storeWith('a'), storeWith('a')])
    expect(loads).toBe(1)
  })

  it('answers what was just written without asking the store', async () => {
    let loads = 0
    const memo = createBindingsStoreMemo(() => 0)
    const load = async (): Promise<DeviceBindingsStore> => {
      loads += 1
      return storeWith('stored-before')
    }
    await memo.read(load)
    memo.written(storeWith(null))
    expect(await memo.read(load)).toEqual(storeWith(null))
    expect(loads).toBe(1)
  })

  it('a read that started before a write never replaces what was written', async () => {
    const gate = deferred()
    const memo = createBindingsStoreMemo(() => 0)
    const slow = memo.read(() => gate.promise)
    memo.written(storeWith(null))
    gate.resolve(storeWith('older'))
    // The slow reader still gets what it read…
    expect(await slow).toEqual(storeWith('older'))
    // …and nobody after it does.
    expect(
      await memo.read(async () => {
        throw new Error('the store must not be asked')
      }),
    ).toEqual(storeWith(null))
  })

  it('a failed read is not remembered, and what was held stays held', async () => {
    let clock = 0
    const memo = createBindingsStoreMemo(() => clock)
    await memo.read(async () => storeWith('a'))
    clock = BINDINGS_STORE_REVALIDATE_MS
    await expect(
      memo.read(async () => {
        throw new Error('settings door timed out')
      }),
    ).rejects.toThrow('settings door timed out')
    // The next caller reaches the store again — the failure latched nothing.
    expect(await memo.read(async () => storeWith('b'))).toEqual(storeWith('b'))
  })

  it('asks the store again once the window has passed, so an outside write heals', async () => {
    let clock = 0
    let stored = storeWith('a')
    let loads = 0
    const memo = createBindingsStoreMemo(() => clock)
    const load = async (): Promise<DeviceBindingsStore> => {
      loads += 1
      return stored
    }
    await memo.read(load)
    stored = storeWith('restored')
    clock = BINDINGS_STORE_REVALIDATE_MS - 1
    expect(await memo.read(load)).toEqual(storeWith('a'))
    clock = BINDINGS_STORE_REVALIDATE_MS
    expect(await memo.read(load)).toEqual(storeWith('restored'))
    expect(loads).toBe(2)
  })

  it('invalidate forgets the held record', async () => {
    let loads = 0
    const memo = createBindingsStoreMemo(() => 0)
    const load = async (): Promise<DeviceBindingsStore> => {
      loads += 1
      return storeWith('a')
    }
    await memo.read(load)
    memo.invalidate()
    await memo.read(load)
    expect(loads).toBe(2)
  })
})
