import type { StorageLocation } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { locationDeletable } from '../location-deletable'

const BASE: StorageLocation = {
  id: 'recordings:nvme',
  type: 'recordings',
  displayName: 'NVMe',
  providerId: 'filesystem',
  config: { basePath: '/mnt/nvme/rec' },
  nodeId: 'agent-1',
  isSystem: false,
  enabled: false,
  createdAt: 1,
  updatedAt: 2,
}

describe('locationDeletable', () => {
  const ssd: StorageLocation = { ...BASE, id: 'recordings:ssd', enabled: true }
  const frozen: StorageLocation = { ...BASE, id: 'recordings:hdd', enabled: false }

  it('lets a frozen location go when a writable sibling remains', () => {
    expect(locationDeletable(frozen, [ssd, frozen], { cardinality: 'multi' })).toBe(true)
  })

  it('never deletes the only location of a type', () => {
    expect(locationDeletable(ssd, [ssd], { cardinality: 'multi' })).toBe(false)
  })

  it('never deletes the only location still taking writes', () => {
    expect(locationDeletable(ssd, [ssd, frozen], { cardinality: 'multi' })).toBe(false)
  })

  it('never deletes a single-cardinality location', () => {
    expect(locationDeletable(ssd, [ssd, frozen], { cardinality: 'single' })).toBe(false)
  })

  it('deletes the row the system keeps for a node only once the node was removed', () => {
    const models = { cardinality: 'single', perNode: true } as const
    const kept: StorageLocation = { ...BASE, id: 'models:garage', enabled: true, mode: 'active' }
    const left: StorageLocation = { ...kept, id: 'models:attic', enabled: false, mode: 'disabled' }
    expect(locationDeletable(kept, [kept, left], models)).toBe(false)
    expect(locationDeletable(left, [kept, left], models)).toBe(true)
    // Read-only is not removed.
    expect(locationDeletable({ ...left, mode: 'readonly' }, [kept, left], models)).toBe(false)
  })
})
