/**
 * planning#1204: the class a persisted row is rebuilt with after a restart. A folded node is
 * stored as `lock`; a lookup by type alone found no class and the lock vanished at the next boot.
 */
import { DeviceType, type DeviceClassRow } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { MatterBrokerAddon } from '../addon.js'
import { MatterNodeDevice } from '../devices/matter-node-device.js'

class ProbeAddon extends MatterBrokerAddon {
  classOf(row: DeviceClassRow): unknown {
    return this.deviceClassForRow(row)
  }
}

const NODE = 'matter:inst-1a2b:1008266634209574297'

describe('MatterBrokerAddon restore class', () => {
  const addon = new ProbeAddon()

  it('rebuilds a folded node, stored as a lock, as its node', () => {
    expect(addon.classOf({ type: DeviceType.Lock, stableId: NODE })).toBe(MatterNodeDevice)
  })

  it('rebuilds a node that is still a container', () => {
    expect(addon.classOf({ type: DeviceType.Container, stableId: NODE })).toBe(MatterNodeDevice)
  })

  it('leaves an endpoint child to its node, whatever its type', () => {
    expect(addon.classOf({ type: DeviceType.Lock, stableId: `${NODE}-1` })).toBeUndefined()
    expect(addon.classOf({ type: DeviceType.Switch, stableId: `${NODE}-2` })).toBeUndefined()
  })
})
