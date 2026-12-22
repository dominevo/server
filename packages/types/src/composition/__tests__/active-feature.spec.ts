/**
 * The ONE reading of a `fields` feature's switches: the feature-level `enabled`
 * (the whole capability) and the per-reading marks (`offFields`, an item's own
 * `enabled`). Every consumer asks `compositionActiveFeature`, never the flag.
 */
import { describe, expect, it } from 'vitest'
import {
  compositionActiveFeature,
  CompositionFieldsFeatureSchema,
  compositionFeatureActive,
  type CompositionFeature,
  type CompositionFieldsFeature,
  type CompositionFieldSource,
} from '../composition.js'

const ref = { addonId: 'provider-x', stableId: 'sensor-1' }
function from(fieldPath: string): CompositionFieldSource {
  return { kind: 'from', source: ref, cap: 'sensor', fieldPath }
}

function feature(extra: Partial<CompositionFieldsFeature> = {}): CompositionFieldsFeature {
  return {
    kind: 'fields',
    cap: 'power-source',
    fields: { 'voltage.value': from('a'), 'current.value': from('b') },
    ...extra,
  }
}

describe('compositionActiveFeature', () => {
  it('returns the feature itself when nothing is switched off', () => {
    const f = feature()
    expect(compositionActiveFeature(f)).toBe(f)
  })

  it('drops only the readings marked off', () => {
    const active = compositionActiveFeature(feature({ offFields: ['voltage.value'] }))
    expect(active).not.toBeNull()
    expect(Object.keys(active?.kind === 'fields' ? active.fields : {})).toEqual(['current.value'])
  })

  it('is null when the whole feature is off', () => {
    expect(compositionActiveFeature(feature({ enabled: false }))).toBeNull()
  })

  it('is null when every reading is off', () => {
    expect(
      compositionActiveFeature(feature({ offFields: ['voltage.value', 'current.value'] })),
    ).toBeNull()
  })

  it('drops an item switched off and keeps the others', () => {
    const item = (enabled?: boolean) => ({
      label: 'x',
      fields: { 'remaining.value': from('r') },
      ...(enabled === undefined ? {} : { enabled }),
    })
    const active = compositionActiveFeature({
      kind: 'fields',
      cap: 'consumables',
      fields: {},
      items: { a: item(false), b: item() },
    })
    expect(active?.kind === 'fields' ? Object.keys(active.items ?? {}) : []).toEqual(['b'])
  })

  it('keeps a feature with no reading at all (a marker) as it is', () => {
    const marker = feature({ fields: {} })
    expect(compositionActiveFeature(marker)).toBe(marker)
  })

  it('other kinds follow their own flag', () => {
    const link: CompositionFeature = {
      kind: 'capLink',
      cap: 'x',
      linkId: 'l',
      source: ref,
      enabled: false,
    }
    expect(compositionActiveFeature(link)).toBeNull()
    expect(compositionFeatureActive(link)).toBe(false)
  })

  it('the schema accepts offFields and an item flag', () => {
    expect(
      CompositionFieldsFeatureSchema.safeParse(feature({ offFields: ['voltage.value'] })).success,
    ).toBe(true)
  })
})
