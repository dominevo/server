/** Which references a selective re-point moves, and the settings half of it (planning#1462). */
import { describe, expect, it } from 'vitest'
import type { IScopedLogger } from '../../interfaces/logging.js'
import { repointSelector, sameReference, selectionEcho } from '../repoint-selection.js'
import { returnSelectedSettings } from '../repoint-settings-back.js'

const PARENT = 1
const OLD_CHILD = 5
const CHILD = 8

const ref = (refId: string, owner = 'o', kind = 'export') => ({ owner, kind, refId })

describe('repointSelector', () => {
  it('without a selection every reference moves', () => {
    expect(repointSelector({ fromDeviceId: PARENT })(ref('anything'))).toBe(true)
    expect(selectionEcho({})).toEqual({})
  })

  it('an empty selection moves nothing, and still says it was honoured', () => {
    const only = { refs: [], recordedFor: OLD_CHILD }
    expect(repointSelector({ fromDeviceId: PARENT, only })(ref('a'))).toBe(false)
    expect(selectionEcho({ only })).toEqual({ selected: true })
  })

  it('matches an id built from the device under the id it has now', () => {
    const selects = repointSelector({
      fromDeviceId: PARENT,
      only: { refs: [ref(`a:${OLD_CHILD}`), ref('block-1')], recordedFor: OLD_CHILD },
    })
    expect(selects(ref(`a:${PARENT}`))).toBe(true)
    expect(selects(ref('block-1'))).toBe(true)
    expect(selects(ref(`b:${PARENT}`))).toBe(false)
    expect(selects(ref(`a:${PARENT}1`))).toBe(false)
    expect(selects(ref(`a:${PARENT}`, 'other'))).toBe(false)
    expect(selects(ref(`a:${PARENT}`, 'o', 'automation'))).toBe(false)
  })

  it('compares two references across the devices they were reported for', () => {
    expect(sameReference(ref('a:5'), 5, ref('a:1'), 1)).toBe(true)
    expect(sameReference(ref('a:5'), 5, ref('a:7'), 1)).toBe(false)
  })
})

const logger: IScopedLogger = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
  child: () => logger,
  withTags: () => logger,
}

function world(stores: Map<number, Record<string, unknown>>, childParent: number | null = PARENT) {
  const writes: number[] = []
  let failAt = Number.POSITIVE_INFINITY
  const deps = {
    addonId: 'provider',
    logger,
    listRows: async () => [
      { id: PARENT, parentDeviceId: null },
      { id: CHILD, parentDeviceId: childParent },
    ],
    readStore: async (id: number) => ({ ...stores.get(id) }),
    writeStore: async (id: number, patch: Record<string, unknown>) => {
      if (writes.length >= failAt) throw new Error('killed')
      writes.push(id)
      const next = { ...stores.get(id), ...patch }
      stores.set(
        id,
        Object.fromEntries(Object.entries(next).filter(([, value]) => value !== undefined)),
      )
    },
  }
  const run = (dryRun: boolean) =>
    returnSelectedSettings(deps, {
      fromDeviceId: PARENT,
      toDeviceId: CHILD,
      dryRun,
      only: { refs: [ref('offset', 'provider', 'device-link')], recordedFor: OLD_CHILD },
    })
  return {
    run,
    writes,
    failAfter: (n: number) => {
      failAt = n
    },
  }
}

describe('returnSelectedSettings', () => {
  it('hands back the value the parent holds now, and only the recorded fields', async () => {
    const stores = new Map([[PARENT, { offset: 2, own: 'x' }]])
    const w = world(stores)
    expect((await w.run(true)).references.map((r) => r.outcome)).toEqual(['would-repoint'])
    expect(w.writes).toEqual([])
    expect((await w.run(false)).references.map((r) => r.refId)).toEqual(['offset'])
    expect(stores.get(CHILD)).toEqual({ offset: 2 })
    expect(stores.get(PARENT)).toEqual({ own: 'x' })
  })

  it('killed between its two writes, a second run ends in the same place', async () => {
    const stores = new Map([[PARENT, { offset: 2, own: 'x' }]])
    const w = world(stores)
    w.failAfter(1)
    await expect(w.run(false)).rejects.toThrow('killed')
    expect(stores.get(PARENT)).toEqual({ offset: 2, own: 'x' })
    w.failAfter(Number.POSITIVE_INFINITY)
    await w.run(false)
    expect(stores.get(CHILD)).toEqual({ offset: 2 })
    expect(stores.get(PARENT)).toEqual({ own: 'x' })
  })

  it('writes nothing for a child that is not registered under the parent yet', async () => {
    const stores = new Map([[PARENT, { offset: 2 }]])
    const w = world(stores, null)
    expect((await w.run(false)).read).toBe('failed')
    expect(w.writes).toEqual([])
  })
})
