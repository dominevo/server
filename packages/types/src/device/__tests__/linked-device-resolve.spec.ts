import { describe, expect, it } from 'vitest'
import { DeviceType } from '../device-type.js'
import { expandContainer, type LinkCandidate } from '../linked-device-resolve.js'

function candidate(
  id: number,
  parentDeviceId: number | null,
  extra: Partial<LinkCandidate>,
): LinkCandidate {
  return {
    id,
    stableId: `s${id}`,
    parentDeviceId,
    location: null,
    type: DeviceType.Switch,
    ...extra,
  }
}

describe('expandContainer', () => {
  it('keeps a container that carries a function cap as itself', () => {
    const container = candidate(1, null, { type: DeviceType.Container, hasFunctionCap: true })
    const child = candidate(2, 1, {})
    const byId = new Map([container, child].map((c) => [c.id, c]))
    const byParent = new Map([[1, [child]]])
    const out = new Set<number>()
    expandContainer(1, byId, byParent, new Set(), out)
    expect([...out]).toEqual([1])
  })

  it('expands a container without a function cap into its child', () => {
    const container = candidate(1, null, { type: DeviceType.Container })
    const child = candidate(2, 1, {})
    const byId = new Map([container, child].map((c) => [c.id, c]))
    const out = new Set<number>()
    expandContainer(1, byId, new Map([[1, [child]]]), new Set(), out)
    expect([...out]).toEqual([2])
  })
})
