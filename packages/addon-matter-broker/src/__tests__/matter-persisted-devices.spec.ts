import { describe, expect, it, vi } from 'vitest'
import { DeviceType, type DeviceManagerApi, type IDevice } from '@dominevo/types'
import { MatterNodeDevice } from '../devices/matter-node-device.js'
import { createOrKeepNodeDevice } from '../matter-persisted-devices.js'

function fakeDevices() {
  const create = vi.fn(async () => ({}) as IDevice)
  const devices: Pick<DeviceManagerApi, 'create'> = {
    create: create as DeviceManagerApi['create'],
  }
  return { devices, create }
}

const base = {
  stableId: 'matter:b1:7',
  deviceClass: MatterNodeDevice,
  config: { brokerId: 'b1', nodeId: '7', name: 'Aqara Aqara Smart Lock U200' },
  type: DeviceType.Container,
  name: 'Aqara Aqara Smart Lock U200',
  integrationId: 'i1',
}

describe('createOrKeepNodeDevice', () => {
  it('an existing stableId is created without a name: the operator rename stays', async () => {
    const { devices, create } = fakeDevices()
    await createOrKeepNodeDevice({ ...base, devices, exists: true })
    const [, , config, , meta] = create.mock.calls[0] as unknown as unknown[]
    expect(meta).toBeUndefined()
    expect(config).not.toHaveProperty('name')
  })

  it('a new stableId carries the node label as its initial name', async () => {
    const { devices, create } = fakeDevices()
    await createOrKeepNodeDevice({ ...base, devices, exists: false })
    const [, , , , meta] = create.mock.calls[0] as unknown as unknown[]
    expect(meta).toMatchObject({
      name: 'Aqara Aqara Smart Lock U200',
      integrationId: 'i1',
    })
  })
})
