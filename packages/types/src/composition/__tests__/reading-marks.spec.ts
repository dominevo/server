/**
 * The marks of readings switched off (`offFields`) stay consistent when a field
 * path leaves, moves or is re-linked, and survive a card edit (planning#1485).
 */
import { describe, expect, it } from 'vitest'
import { DeviceType } from '../../device/device-type.js'
import { ALL_CAPABILITY_DEFINITIONS } from '../../generated/capability-router-map.js'
import {
  buildCapabilityLookup,
  CompositionSchema,
  type Composition,
  type CompositionFieldsFeature,
  type CompositionSourceDescription,
  type CompositionTargetDescription,
  dropFieldPaths,
  validateComposition,
} from '../index.js'
import { PORCH_COMPOSITION } from '../cards/__fixtures__/stored-compositions.js'
import { decodeCompositionToCards } from '../cards/decode.js'
import { encodeCardsToComposition } from '../cards/encode.js'
import { mergeKeyedArrayItem } from '../customize/keyed-array-compile.js'
import { mergeScalarTarget } from '../customize/scalar-merge.js'
import { compositionUsages, withoutUsage } from '../used-by.js'

const lookupCap = buildCapabilityLookup(ALL_CAPABILITY_DEFINITIONS)
const HA = 'provider-homeassistant'
const CAM = { addonId: HA, stableId: 'cam-1' }
const SENSOR = { addonId: HA, stableId: 'sensor-1' }

const target: CompositionTargetDescription = {
  kind: 'found',
  deviceId: 52,
  type: DeviceType.Camera,
  nativeCaps: new Map(),
}
const sources: ReadonlyMap<string, CompositionSourceDescription> = new Map([
  [`${HA}/${SENSOR.stableId}`, { kind: 'found', deviceId: 51, caps: new Set(['binary']) }],
])

function doorbell(extra: Record<string, unknown>): Composition {
  return CompositionSchema.parse({
    target: { kind: 'existing', device: CAM },
    features: [
      {
        kind: 'fields',
        cap: 'doorbell',
        ...extra,
        fields: {
          lastPressedAt: {
            kind: 'from',
            source: SENSOR,
            cap: 'binary',
            fieldPath: 'lastChangedAt',
          },
          pressCountSinceStart: { kind: 'expression', expr: '0', bindings: {} },
        },
      },
    ],
  })
}

function problemPaths(composition: Composition): readonly string[] {
  return validateComposition(composition, {
    lookupCap,
    self: CAM,
    blockId: null,
    peers: [],
    target,
    sources,
  }).problems.map((p) => p.path)
}

function fieldsOf(composition: Composition): CompositionFieldsFeature {
  const feature = composition.features[0]
  if (feature === undefined || feature.kind !== 'fields') throw new Error('no fields feature')
  return feature
}

describe('removing the usage of a device drops the marks of the fields it removed', () => {
  it('a reading switched off, then its source removed: the composition still validates', () => {
    const before = doorbell({ offFields: ['lastPressedAt'] })
    const usage = compositionUsages(SENSOR, before, 'b1', {}).find(
      (u) => u.kind === 'field-override',
    )
    if (usage === undefined) throw new Error('no usage')
    const after = withoutUsage(before, usage)
    expect(Object.keys(fieldsOf(after).fields)).toEqual(['pressCountSinceStart'])
    expect(fieldsOf(after).offFields).toBeUndefined()
    expect(problemPaths(after)).not.toContain('features[0].offFields')
  })

  it('the only reading still on is removed: the rest is all off and still validates', () => {
    const before = doorbell({ offFields: ['pressCountSinceStart'] })
    const usage = compositionUsages(SENSOR, before, 'b1', {}).find(
      (u) => u.kind === 'field-override',
    )
    if (usage === undefined) throw new Error('no usage')
    const after = withoutUsage(before, usage)
    expect(fieldsOf(after).offFields).toEqual(['pressCountSinceStart'])
    expect(problemPaths(after)).not.toContain('features[0].offFields')
  })

  it('dropFieldPaths keeps the marks of the paths it leaves', () => {
    const feature = fieldsOf(doorbell({ offFields: ['lastPressedAt', 'pressCountSinceStart'] }))
    expect(dropFieldPaths(feature, ['lastPressedAt']).offFields).toEqual(['pressCountSinceStart'])
  })
})

describe('a card edit keeps the readings switched off', () => {
  it('decode then encode returns the marks', () => {
    const marked = CompositionSchema.parse({
      ...PORCH_COMPOSITION,
      features: PORCH_COMPOSITION.features.map((f) =>
        f.kind === 'fields' && f.cap === 'temperature-sensor'
          ? { ...f, offFields: ['lastFetchedAt'] }
          : f,
      ),
    })
    const encoded = encodeCardsToComposition(decodeCompositionToCards(marked).model)
    expect(JSON.stringify(encoded)).toBe(JSON.stringify(marked))
  })
})

describe('a keyed item written into a feature keeps its marks', () => {
  it('mergeKeyedArrayItem carries offFields', () => {
    const current = fieldsOf(doorbell({ offFields: ['pressCountSinceStart'] }))
    const compiled: CompositionFieldsFeature = {
      kind: 'fields',
      cap: 'doorbell',
      fields: {},
      items: { a: { label: 'A', fields: {} } },
    }
    expect(mergeKeyedArrayItem(current, compiled, 'a')?.offFields).toEqual(['pressCountSinceStart'])
  })
})

describe('a row added to a feature stored whole-off', () => {
  const power: CompositionFieldsFeature = {
    kind: 'fields',
    cap: 'power-meter',
    enabled: false,
    fields: {
      'power.electricalW': { kind: 'from', source: SENSOR, cap: 'power-meter', fieldPath: 'x' },
    },
  }
  const energy: CompositionFieldsFeature = {
    kind: 'fields',
    cap: 'power-meter',
    fields: {
      'energy.electricalKwh': { kind: 'from', source: SENSOR, cap: 'power-meter', fieldPath: 'y' },
    },
  }

  it('the new row is on and the old one stays off', () => {
    const merged = mergeScalarTarget(power, energy, 'power-meter', 'energy')
    expect(merged.enabled).toBe(true)
    expect(merged.offFields).toEqual(['power.electricalW'])
  })

  it('a re-point of a row that was off keeps its mark', () => {
    const marked: CompositionFieldsFeature = {
      ...power,
      enabled: true,
      offFields: ['power.electricalW'],
    }
    const merged = mergeScalarTarget(marked, power, 'power-meter', 'power')
    expect(merged.offFields).toEqual(['power.electricalW'])
  })
})
