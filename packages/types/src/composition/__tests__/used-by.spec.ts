import { describe, expect, it } from 'vitest'
import type { CustomizeCatalog } from '../../capabilities/customize-catalog.js'
import type { Composition } from '../composition.js'
import type { CompositionSourceRef } from '../source-ref.js'
import { compositionUsages, withoutUsage } from '../used-by.js'

const HOST: CompositionSourceRef = { addonId: 'provider-x', stableId: 'host' }
const PLUG: CompositionSourceRef = { addonId: 'provider-x', stableId: 'plug' }
const OTHER: CompositionSourceRef = { addonId: 'provider-x', stableId: 'other' }

const CATALOG: CustomizeCatalog = {
  doorbell: {
    version: 1,
    targets: [
      {
        id: 'ring',
        cardinality: 'event',
        shape: 'pulse',
        timestampPath: 'lastPressedAt',
        deviceTypes: [],
        apply: 'add',
        vocabularyCap: 'doorbell',
        sources: [],
        sourceReport: { status: 'assignment-status' },
        advancedExpression: false,
      },
    ],
  },
}

function from(source: CompositionSourceRef, cap: string, fieldPath: string) {
  return { kind: 'from' as const, source, cap, fieldPath }
}

const COMPOSITION: Composition = {
  target: { kind: 'existing', device: HOST },
  features: [
    {
      kind: 'fields',
      cap: 'power-source',
      customizeKind: 'power-source',
      fields: { switchOn: from(PLUG, 'switch', 'on') },
    },
    {
      kind: 'fields',
      cap: 'battery',
      fields: { level: from(PLUG, 'battery', 'level'), mark: from(OTHER, 'battery', 'level') },
    },
    {
      kind: 'fields',
      cap: 'doorbell',
      fields: { lastPressedAt: from(PLUG, 'event-emitter', 'last') },
    },
    {
      kind: 'fields',
      cap: 'consumables',
      fields: {},
      items: { filter: { label: 'Filter', fields: { 'status.value': from(PLUG, 'x', 'y') } } },
    },
    { kind: 'capLink', cap: 'ptz-control', linkId: 'ptz', source: PLUG },
    {
      kind: 'fields',
      cap: 'running-state',
      enabled: false,
      customizeKind: 'follow-switch',
      fields: {},
    },
  ],
}

describe('compositionUsages', () => {
  it('names each kind that reads the device, and none that does not', () => {
    const kinds = compositionUsages(PLUG, COMPOSITION, 'b1', CATALOG).map((u) => u.kind)
    expect(kinds.toSorted()).toEqual(
      ['cap-link', 'event', 'field-override', 'keyed-items', 'power-source'].toSorted(),
    )
    expect(compositionUsages(HOST, COMPOSITION, 'b1', CATALOG)).toEqual([])
  })

  it('keeps the block, the feature and the paths of the read', () => {
    const usage = compositionUsages(PLUG, COMPOSITION, 'b1', CATALOG).find(
      (u) => u.kind === 'field-override',
    )
    expect(usage).toMatchObject({ blockId: 'b1', cap: 'battery', fieldPaths: ['level'] })
  })
})

describe('withoutUsage', () => {
  it('drops only the fields that read the device and keeps the marked neighbour', () => {
    const usage = compositionUsages(PLUG, COMPOSITION, 'b1', CATALOG).find(
      (u) => u.kind === 'field-override',
    )
    if (usage === undefined) throw new Error('no usage')
    const next = withoutUsage(COMPOSITION, usage)
    const battery = next.features.find((f) => f.cap === 'battery')
    expect(battery?.kind === 'fields' && Object.keys(battery.fields)).toEqual(['mark'])
    expect(next.features).toHaveLength(COMPOSITION.features.length)
  })

  it('drops a feature that is left with nothing, and a cap link whole', () => {
    const all = compositionUsages(PLUG, COMPOSITION, 'b1', CATALOG)
    const power = all.find((u) => u.kind === 'power-source')
    const link = all.find((u) => u.kind === 'cap-link')
    if (power === undefined || link === undefined) throw new Error('no usage')
    const next = withoutUsage(withoutUsage(COMPOSITION, power), link)
    expect(next.features.map((f) => f.cap)).toEqual([
      'battery',
      'doorbell',
      'consumables',
      'running-state',
    ])
  })

  it('removes the items of a keyed feature that read the device', () => {
    const usage = compositionUsages(PLUG, COMPOSITION, 'b1', CATALOG).find(
      (u) => u.kind === 'keyed-items',
    )
    if (usage === undefined) throw new Error('no usage')
    const next = withoutUsage(COMPOSITION, usage)
    expect(next.features.find((f) => f.cap === 'consumables')).toBeUndefined()
  })
})
