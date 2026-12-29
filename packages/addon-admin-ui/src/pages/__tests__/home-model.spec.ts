import { describe, expect, it } from 'vitest'
import { type LocationRow, summariseLocations } from '../home-model'

const row = (id: string, type: string): LocationRow => ({
  id,
  type,
  displayName: id,
  config: {},
  mode: 'active',
  capacity: { totalBytes: 100, availableBytes: 25 },
})

describe('the storage list of Home', () => {
  it('leaves out the models folders, one per node on disks the other rows already tell', () => {
    expect(
      summariseLocations([row('recordings:default', 'recordings'), row('models:attic', 'models')]),
    ).toEqual([{ id: 'recordings:default', name: 'recordings:default', usedPercent: 75 }])
  })
})
