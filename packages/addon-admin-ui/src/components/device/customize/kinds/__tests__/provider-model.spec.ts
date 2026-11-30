/**
 * The provider rows of the Customize table (planning#815 P1b): one row per
 * capability where the operator has a CHOICE, the active provider told from
 * `isWrapperBinding` (D13), and the writes Save sends: `setWrapperActive`,
 * the one authority, nothing else.
 */
import type { DeviceBindingEntry } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { NO_WRAPPER, planProviderWrites, providerRows, type BindableCap } from '../provider-model'

function entry(over: Partial<DeviceBindingEntry> & Pick<DeviceBindingEntry, 'capName'>) {
  return {
    providerAddonId: 'native-a',
    providerNodeId: 'hub',
    nativeAddonId: 'native-a',
    ...over,
  } satisfies DeviceBindingEntry
}

const SNAPSHOT: BindableCap = { capName: 'snapshot', wrappers: ['stream-broker'] }

describe('providerRows', () => {
  it('lists a native cap that has a wrapper to choose, active = the native one', () => {
    const rows = providerRows([entry({ capName: 'snapshot' })], [SNAPSHOT])
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      capName: 'snapshot',
      activeId: NO_WRAPPER,
      nativeAddonId: 'native-a',
      providerNodeId: 'hub',
    })
    expect(rows[0]?.choices.map((c) => c.id)).toEqual([NO_WRAPPER, 'stream-broker'])
  })

  it('tells a wrapper-served cap by isWrapperBinding, not by comparing ids itself', () => {
    const rows = providerRows(
      [entry({ capName: 'snapshot', providerAddonId: 'stream-broker', providerNodeId: 'n2' })],
      [SNAPSHOT],
    )
    expect(rows[0]).toMatchObject({ activeId: 'stream-broker', providerNodeId: 'n2' })
  })

  it('lists an unbound cap whose wrapper can be activated (snapshot on a camera with no endpoint)', () => {
    const rows = providerRows([], [SNAPSHOT])
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ activeId: NO_WRAPPER, nativeAddonId: '', providerNodeId: '' })
  })

  it('lists no row where nothing can be chosen', () => {
    const rows = providerRows(
      [entry({ capName: 'device-ops' })],
      [{ capName: 'device-ops', wrappers: [] }],
    )
    expect(rows).toEqual([])
  })

  it('never lists a collection source: setWrapperActive refuses it by name', () => {
    const rows = providerRows(
      [entry({ capName: 'detections', collectionSource: true })],
      [{ capName: 'detections', wrappers: ['x'] }],
    )
    expect(rows).toEqual([])
  })

  it('keeps the active wrapper a bindable list no longer names, so the stored choice stays visible', () => {
    const rows = providerRows(
      [entry({ capName: 'snapshot', providerAddonId: 'gone-wrapper' })],
      [SNAPSHOT],
    )
    expect(rows[0]?.activeId).toBe('gone-wrapper')
    expect(rows[0]?.choices.map((c) => c.id)).toContain('gone-wrapper')
  })

  it('sorts by capability name', () => {
    const rows = providerRows(
      [],
      [
        { capName: 'b-cap', wrappers: ['w'] },
        { capName: 'a-cap', wrappers: ['w'] },
      ],
    )
    expect(rows.map((r) => r.capName)).toEqual(['a-cap', 'b-cap'])
  })
})

describe('planProviderWrites', () => {
  const rows = providerRows(
    [entry({ capName: 'snapshot', providerAddonId: 'stream-broker' }), entry({ capName: 'ptz' })],
    [SNAPSHOT, { capName: 'ptz', wrappers: ['autotrack'] }],
  )

  it('writes nothing for a draft equal to the stored state', () => {
    expect(planProviderWrites(rows, {})).toEqual([])
    expect(planProviderWrites(rows, { snapshot: 'stream-broker', ptz: NO_WRAPPER })).toEqual([])
  })

  it('activates the picked wrapper', () => {
    expect(planProviderWrites(rows, { ptz: 'autotrack' })).toEqual([
      { capName: 'ptz', wrapperAddonId: 'autotrack', active: true },
    ])
  })

  it('reverting to native deactivates the wrapper that is stored', () => {
    expect(planProviderWrites(rows, { snapshot: NO_WRAPPER })).toEqual([
      { capName: 'snapshot', wrapperAddonId: 'stream-broker', active: false },
    ])
  })

  it('ignores a draft for a cap that has no row', () => {
    expect(planProviderWrites(rows, { nope: 'x' })).toEqual([])
  })
})
