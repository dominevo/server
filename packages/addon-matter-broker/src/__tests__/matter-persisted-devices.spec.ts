import { describe, expect, it } from 'vitest'
import {
  DeviceType,
  type DeviceManagerApi,
  type IDevice,
  type InitialDeviceMeta,
} from '@dominevo/types'
import { MatterNodeDevice } from '../devices/matter-node-device.js'
import { createOrKeepNodeDevice, type PersistedRowRef } from '../matter-persisted-devices.js'

interface CreateCall {
  readonly stableId: string
  readonly config: Record<string, unknown>
  readonly meta: InitialDeviceMeta | undefined
}

/** A `create` that records its call and hands back a minimal device built from the real class. */
function recordingDevices(calls: CreateCall[]): Pick<DeviceManagerApi, 'create'> {
  return {
    async create<T extends IDevice>(
      stableId: string,
      _deviceClass: unknown,
      config: Record<string, unknown>,
      _parent?: number | null,
      meta?: InitialDeviceMeta,
    ): Promise<T> {
      calls.push({ stableId, config, meta })
      throw new CreateReached()
    },
  }
}

class CreateReached extends Error {}

const STABLE_ID = 'matter:b1:7'
const base = {
  stableId: STABLE_ID,
  deviceClass: MatterNodeDevice,
  config: { brokerId: 'b1', nodeId: '7', name: 'Aqara Aqara Smart Lock U200' },
  type: DeviceType.Container,
  name: 'Aqara Aqara Smart Lock U200',
  integrationId: 'i1',
}
const persistedRow: PersistedRowRef = { stableId: STABLE_ID, parentDeviceId: null }

async function adopt(
  list: () => Promise<readonly PersistedRowRef[]>,
): Promise<readonly CreateCall[]> {
  const calls: CreateCall[] = []
  await createOrKeepNodeDevice({ ...base, devices: recordingDevices(calls), list }).catch(
    (err: unknown) => {
      if (!(err instanceof CreateReached)) throw err
    },
  )
  return calls
}

describe('createOrKeepNodeDevice', () => {
  it('a persisted stableId (registry empty) is created without a name: the operator rename stays', async () => {
    const [call] = await adopt(async () => [persistedRow])
    expect(call?.meta).toBeUndefined()
    expect(call?.config).not.toHaveProperty('name')
  })

  it('an unknown stableId carries the node label as its initial name', async () => {
    const [call] = await adopt(async () => [])
    expect(call?.meta).toMatchObject({ name: 'Aqara Aqara Smart Lock U200', integrationId: 'i1' })
  })

  it('a failed persisted read creates nothing', async () => {
    const calls: CreateCall[] = []
    await expect(
      createOrKeepNodeDevice({
        ...base,
        devices: recordingDevices(calls),
        list: async () => {
          throw new Error('device-manager not ready')
        },
      }),
    ).rejects.toThrow('device-manager not ready')
    expect(calls).toEqual([])
  })
})
