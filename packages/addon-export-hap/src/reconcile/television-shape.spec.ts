import { canonicalHash } from '@dominevo/types/node'
import { describe, expect, it } from 'vitest'

import {
  type AccessoryShape,
  accessoryShapeKey,
  normaliseShapeInputs,
  TELEVISION_STRUCTURE_VERSION,
} from './accessory-shape.js'

const television: AccessoryShape = {
  inputs: {
    kind: 'television',
    deviceType: 'media-player',
    features: [],
    caps: ['media-player'],
    role: null,
    name: 'TV',
  },
  recordability: null,
}

describe('accessoryShapeKey for a television', () => {
  it('differs from the key a pre-primary-service build advertised, so the TV rebuilds once', () => {
    const legacy = canonicalHash(normaliseShapeInputs(television.inputs))
    expect(accessoryShapeKey(television)).not.toBe(legacy)
  })

  it('is keyed by structure version 3 (DisplayOrder + InputDeviceType), moving once', () => {
    expect(TELEVISION_STRUCTURE_VERSION).toBe(3)
    const v2 = canonicalHash({ ...normaliseShapeInputs(television.inputs), structure: 2 })
    expect(accessoryShapeKey(television)).not.toBe(v2)
    expect(accessoryShapeKey(television)).toBe(accessoryShapeKey({ ...television }))
  })

  it('leaves the key of every other kind untouched', () => {
    const generic: AccessoryShape = {
      ...television,
      inputs: { ...television.inputs, kind: 'generic' },
    }
    expect(accessoryShapeKey(generic)).toBe(canonicalHash(normaliseShapeInputs(generic.inputs)))
  })
})
