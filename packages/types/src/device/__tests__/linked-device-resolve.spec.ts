import { describe, expect, it } from 'vitest'
import { DeviceType } from '../device-type.js'
import { expandContainer, legacyAutoLinkIds, type LinkCandidate } from '../linked-device-resolve.js'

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
  it('expands a container whose only caps are status and probe caps into its child', () => {
    // Every device carries status, probe and ops caps, so the hub reports
    // `hasFunctionCap: true` for a container too (planning#1526).
    const container = candidate(1, null, {
      type: DeviceType.Container,
      hasFunctionCap: true,
      probed: true,
    })
    const child = candidate(2, 1, {})
    const byId = new Map([container, child].map((c) => [c.id, c]))
    const byParent = new Map([[1, [child]]])
    const out = new Set<number>()
    expandContainer(1, byId, byParent, new Set(), out)
    expect([...out]).toEqual([2])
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

describe('legacyAutoLinkIds', () => {
  it('names the child of a same-room container, never the container', () => {
    const camera = candidate(1, null, { type: DeviceType.Camera, location: 'room' })
    const container = candidate(2, null, {
      type: DeviceType.Container,
      location: 'room',
      hasFunctionCap: true,
      probed: true,
    })
    const child = candidate(3, 2, { location: 'room', hasFunctionCap: true, probed: true })
    const ids = legacyAutoLinkIds({
      selfId: 1,
      selfLocation: 'room',
      candidates: [camera, container, child],
    })
    expect(ids).toEqual([3])
  })
})
