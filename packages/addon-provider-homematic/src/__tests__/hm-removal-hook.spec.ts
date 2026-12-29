import { describe, expect, it } from 'vitest'
import type { IScopedLogger } from '@dominevo/types'
import { createHmRemovalHook } from '../hm-removal-hook.js'

const logger: IScopedLogger = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
  child: () => logger,
  withTags: () => logger,
}

function build(stores: Map<number, Record<string, unknown>>) {
  const writes: Array<{ id: number; patch: Record<string, unknown> }> = []
  const hook = createHmRemovalHook({
    addonId: 'provider-homematic',
    logger,
    listRows: async () => [
      { id: 1, parentDeviceId: null },
      { id: 2, parentDeviceId: 1 },
      { id: 3, parentDeviceId: null },
    ],
    readStore: async (id) => ({ ...(stores.get(id) ?? {}) }),
    writeStore: async (id, patch) => {
      writes.push({ id, patch })
      stores.set(id, { ...(stores.get(id) ?? {}), ...patch })
    },
  })
  return { hook, writes, stores }
}

describe('provider-homematic removal hook re-point', () => {
  it('copies the child settings onto its parent container and reports each', async () => {
    const { hook, stores } = build(new Map([[2, { climateOffsetC: 1.5, label: 'Open' }]]))
    const result = await hook.repointDeviceReferences?.({
      fromDeviceId: 2,
      toDeviceId: 1,
      dryRun: false,
    })
    expect(result?.read).toBe('ok')
    expect(result?.references.map((r) => [r.refId, r.outcome])).toEqual([
      ['climateOffsetC', 'repointed'],
      ['label', 'repointed'],
    ])
    expect(stores.get(1)).toEqual({ climateOffsetC: 1.5, label: 'Open' })
  })

  it('a dry run reports without writing', async () => {
    const { hook, writes } = build(new Map([[2, { label: 'Open' }]]))
    const result = await hook.repointDeviceReferences?.({
      fromDeviceId: 2,
      toDeviceId: 1,
      dryRun: true,
    })
    expect(result?.references[0]?.outcome).toBe('would-repoint')
    expect(writes).toEqual([])
  })

  it('keeps a value the folded device already has', async () => {
    const { hook, stores } = build(
      new Map([
        [2, { label: 'Child' }],
        [1, { label: 'Container' }],
      ]),
    )
    const result = await hook.repointDeviceReferences?.({
      fromDeviceId: 2,
      toDeviceId: 1,
      dryRun: false,
    })
    expect(result?.references[0]?.outcome).toBe('merged')
    expect(stores.get(1)).toEqual({ label: 'Container' })
  })

  it('any other pair holds nothing', async () => {
    const { hook, writes } = build(new Map([[2, { label: 'x' }]]))
    for (const [from, to] of [
      [2, 3],
      [1, 2],
      [2, 99],
    ] as const) {
      const result = await hook.repointDeviceReferences?.({
        fromDeviceId: from,
        toDeviceId: to,
        dryRun: false,
      })
      expect(result).toEqual({ read: 'ok', error: null, references: [] })
    }
    expect(writes).toEqual([])
  })

  it('hands the recorded settings back to the child and keeps the rest', async () => {
    const { hook, stores } = build(new Map([[1, { label: 'Renamed since', own: 7 }]]))
    const only = {
      refs: [{ owner: 'provider-homematic', kind: 'device-link' as const, refId: 'label' }],
      recordedFor: 9,
    }
    const result = await hook.repointDeviceReferences?.({
      fromDeviceId: 1,
      toDeviceId: 2,
      dryRun: false,
      only,
    })
    expect(result?.references.map((r) => [r.refId, r.outcome])).toEqual([['label', 'repointed']])
    expect(result?.selected).toBe(true)
    expect(stores.get(2)).toEqual({ label: 'Renamed since' })
    expect(stores.get(1)).toEqual({ label: undefined, own: 7 })
  })

  it('a preview judges the parent without the settings that go back first', async () => {
    const { hook, writes } = build(
      new Map([
        [2, { label: 'Second', own: 1 }],
        [1, { label: 'First', own: 7 }],
      ]),
    )
    const result = await hook.repointDeviceReferences?.({
      fromDeviceId: 2,
      toDeviceId: 1,
      dryRun: true,
      targetWithout: {
        refs: [{ owner: 'provider-homematic', kind: 'device-link', refId: 'label' }],
      },
    })
    expect(result?.references.map((r) => [r.refId, r.outcome])).toEqual([
      ['label', 'would-repoint'],
      ['own', 'merged'],
    ])
    expect(writes).toEqual([])
  })

  it('a change of form hands back every setting, the ones made since included', async () => {
    const { hook, stores } = build(new Map([[1, { label: 'Moved', since: 7 }]]))
    const only = { refs: [], recordedFor: 9, settingsOf: 'provider-homematic' }
    await hook.repointDeviceReferences?.({ fromDeviceId: 1, toDeviceId: 2, dryRun: false, only })
    expect(stores.get(2)).toEqual({ label: 'Moved', since: 7 })
    expect(stores.get(1)).toEqual({ label: undefined, since: undefined })
  })
})
