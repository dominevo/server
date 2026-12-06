import { describe, expect, it } from 'vitest'
import { areaIncludes, areaPath, wouldCreateCycle } from '../area-tree.js'
import { AreaBodySchema, type Area } from '../entities.js'

const areas: readonly Area[] = [
  { id: 'casa', name: 'Casa', parentId: null },
  { id: 'piano-terra', name: 'Piano terra', parentId: 'casa' },
  { id: 'cucina', name: 'Cucina', parentId: 'piano-terra' },
  { id: 'garage', name: 'Garage', parentId: null },
]

const cyclic: readonly Area[] = [
  { id: 'a', name: 'A', parentId: 'b' },
  { id: 'b', name: 'B', parentId: 'a' },
]

describe('AreaBodySchema', () => {
  it('requires a parentId (null for a root) and keeps the optional fields', () => {
    expect(AreaBodySchema.safeParse({ name: 'Casa' }).success).toBe(false)
    expect(AreaBodySchema.safeParse({ name: 'Casa', parentId: null }).success).toBe(true)
    expect(AreaBodySchema.safeParse({ name: 'Casa', parentId: '' }).success).toBe(false)
    const parsed = AreaBodySchema.parse({ name: ' Casa ', parentId: 'x', order: 2 })
    expect(parsed).toMatchObject({ name: 'Casa', parentId: 'x', order: 2 })
  })
})

describe('areaIncludes', () => {
  it('is the area plus every descendant', () => {
    expect([...areaIncludes(areas, 'casa')].toSorted()).toEqual(['casa', 'cucina', 'piano-terra'])
    expect([...areaIncludes(areas, 'cucina')]).toEqual(['cucina'])
  })
  it('an unknown id includes nothing', () => {
    expect(areaIncludes(areas, 'nope').size).toBe(0)
  })
  it('terminates on a corrupt cycle', () => {
    expect([...areaIncludes(cyclic, 'a')].toSorted()).toEqual(['a', 'b'])
  })
})

describe('areaPath', () => {
  it('is root first', () => {
    expect(areaPath(areas, 'cucina').map((a) => a.name)).toEqual(['Casa', 'Piano terra', 'Cucina'])
  })
  it('unknown is empty and a cycle stops', () => {
    expect(areaPath(areas, 'nope')).toEqual([])
    expect(areaPath(cyclic, 'a').length).toBeLessThanOrEqual(2)
  })
})

describe('wouldCreateCycle', () => {
  it('refuses a descendant or itself as parent, allows a root', () => {
    expect(wouldCreateCycle(areas, 'casa', 'cucina')).toBe(true)
    expect(wouldCreateCycle(areas, 'cucina', null)).toBe(false)
    expect(wouldCreateCycle(areas, 'x', 'x')).toBe(true)
    expect(wouldCreateCycle(areas, 'cucina', 'garage')).toBe(false)
  })
})
