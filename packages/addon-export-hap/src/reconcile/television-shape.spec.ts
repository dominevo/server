import { canonicalHash } from '@dominevo/types/node'
import { describe, expect, it } from 'vitest'

import { type AccessoryShape, accessoryShapeKey, normaliseShapeInputs } from './accessory-shape.js'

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

  it('leaves the key of every other kind untouched', () => {
    const generic: AccessoryShape = {
      ...television,
      inputs: { ...television.inputs, kind: 'generic' },
    }
    expect(accessoryShapeKey(generic)).toBe(canonicalHash(normaliseShapeInputs(generic.inputs)))
  })
})
