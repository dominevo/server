/**
 * The stable-id directory a generated automation keeps: one device listing held
 * in memory, read again only when the registry said it changed.
 */
import { describe, expect, it } from 'vitest'
import {
  STABLE_ID_SAFETY_NET_MS,
  StableIdDirectory,
  type StableIdDevice,
} from '../condition-eval.js'

const LISTING: readonly StableIdDevice[] = [{ id: 9, stableId: 'ha:out', addonId: 'ha' }]

describe('StableIdDirectory', () => {
  it('reads the listing once for any number of reconciles', async () => {
    let loads = 0
    const directory = new StableIdDirectory(
      async () => {
        loads += 1
        return LISTING
      },
      () => 0,
    )
    for (let i = 0; i < 40; i += 1) expect((await directory.read()).get('ha:out')).toBe(9)
    expect(loads).toBe(1)
  })

  it('reads again after the registry changed, and only once for the change', async () => {
    let listing = LISTING
    let loads = 0
    const directory = new StableIdDirectory(
      async () => {
        loads += 1
        return listing
      },
      () => 0,
    )
    await directory.read()
    listing = [...LISTING, { id: 12, stableId: 'ha:in', addonId: 'ha' }]
    directory.invalidate()
    directory.invalidate()
    expect((await directory.read()).get('ha:in')).toBe(12)
    await directory.read()
    expect(loads).toBe(2)
  })

  it('shares one read between callers that arrive while it runs', async () => {
    let loads = 0
    const directory = new StableIdDirectory(
      async () => {
        loads += 1
        return LISTING
      },
      () => 0,
    )
    await Promise.all([directory.read(), directory.read(), directory.read()])
    expect(loads).toBe(1)
  })

  it('a failed read rejects, is not remembered, and the next read asks again', async () => {
    let fail = true
    let loads = 0
    const directory = new StableIdDirectory(
      async () => {
        loads += 1
        if (fail) throw new Error('hub busy')
        return LISTING
      },
      () => 0,
    )
    await expect(directory.read()).rejects.toThrow('hub busy')
    fail = false
    expect((await directory.read()).get('ha:out')).toBe(9)
    expect(loads).toBe(2)
  })

  it('a registry change during a read is not lost: the next read asks again', async () => {
    let loads = 0
    let release: (rows: readonly StableIdDevice[]) => void = () => {}
    const directory = new StableIdDirectory(
      () => {
        loads += 1
        return new Promise<readonly StableIdDevice[]>((resolve) => {
          release = resolve
        })
      },
      () => 0,
    )
    const first = directory.read()
    directory.invalidate()
    release(LISTING)
    await first
    const second = directory.read()
    release([{ id: 12, stableId: 'ha:out', addonId: 'ha' }])
    expect((await second).get('ha:out')).toBe(12)
    expect(loads).toBe(2)
  })

  it('reads again once the safety net elapsed, with no event at all', async () => {
    let at = 0
    let loads = 0
    const directory = new StableIdDirectory(
      async () => {
        loads += 1
        return LISTING
      },
      () => at,
    )
    await directory.read()
    at = STABLE_ID_SAFETY_NET_MS - 1
    await directory.read()
    expect(loads).toBe(1)
    at = STABLE_ID_SAFETY_NET_MS
    await directory.read()
    expect(loads).toBe(2)
  })
})
