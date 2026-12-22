/**
 * One reading of a capability switched off leaves the others planned: the
 * switch of a row is its own, not the whole capability's (planning#1485).
 */
import { describe, expect, it } from 'vitest'
import { DeviceType } from '../../device/device-type.js'
import { ALL_CAPABILITY_DEFINITIONS } from '../../generated/capability-router-map.js'
import {
  buildCapabilityLookup,
  CompositionSchema,
  compositionSourceRefs,
  forwardSourceRefs,
  validateComposition,
  type Composition,
  type CompositionSourceDescription,
  type CompositionTargetDescription,
} from '../index.js'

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

function doorbell(extra: Record<string, unknown> = {}): Composition {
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

function verdictOf(composition: Composition) {
  return validateComposition(composition, {
    lookupCap,
    self: CAM,
    blockId: null,
    peers: [],
    target,
    sources,
  })
}

describe('a reading switched off on a feature of several readings', () => {
  it('plans both readings when nothing is off', () => {
    const v = verdictOf(doorbell())
    expect(v.fields.map((f) => f.path).sort()).toEqual(['lastPressedAt', 'pressCountSinceStart'])
  })

  it('plans only the reading that is on; the one off is not claimed', () => {
    const v = verdictOf(doorbell({ offFields: ['pressCountSinceStart'] }))
    expect(v.fields.map((f) => f.path)).toEqual(['lastPressedAt'])
  })

  it('every reading off plans nothing, as a switched-off feature does', () => {
    const v = verdictOf(doorbell({ offFields: ['lastPressedAt', 'pressCountSinceStart'] }))
    expect(v.fields).toEqual([])
    expect(
      compositionSourceRefs(doorbell({ offFields: ['lastPressedAt', 'pressCountSinceStart'] })),
    ).toEqual([])
  })

  it('a path switched off that the feature does not write is refused', () => {
    const v = verdictOf(doorbell({ offFields: ['nope'] }))
    expect(v.ok).toBe(false)
    expect(v.problems.map((p) => p.path)).toContain('features[0].offFields')
  })

  it('a feature switched off whole stays off', () => {
    expect(verdictOf(doorbell({ enabled: false })).fields).toEqual([])
    expect(forwardSourceRefs(doorbell({ enabled: false }))).toEqual([])
  })
})
