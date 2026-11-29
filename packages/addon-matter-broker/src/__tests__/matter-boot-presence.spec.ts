import { afterEach, describe, expect, it } from 'vitest'
import { DeviceType } from '@dominevo/types'
import { matterNodes } from '../matter-gateway.js'
import { activeEndpoint } from './matter-device-fixture.js'
import { setBrokerDevicesOnline, type OfflineTarget } from '../matter-broker-offline.js'

type Status = { online: boolean; unknown?: true }

afterEach(() => {
  matterNodes.clear()
})

function snapshot(online: boolean | null) {
  return { nodeId: '1', label: 'node', online, endpoints: [] }
}

describe('presence at boot, for every Matter device', () => {
  it('a non-lock device whose node was never contacted stays unknown, then follows the first answer', async () => {
    matterNodes.setNodes('b1', [snapshot(null)])
    const fx = await activeEndpoint({
      type: DeviceType.Sensor,
      capabilities: ['air-quality-sensor'],
    })
    expect(fx.device.runtimeState.getCapState<Status>('device-status')?.unknown).toBe(true)

    matterNodes.setNodes('b1', [snapshot(true)])
    const online = fx.device.runtimeState.getCapState<Status>('device-status')
    expect(online).toMatchObject({ online: true })
    expect(online?.unknown).toBeUndefined()
  })

  it('a node that answered offline reads offline, never unknown', async () => {
    matterNodes.setNodes('b1', [snapshot(null)])
    const fx = await activeEndpoint({
      type: DeviceType.Sensor,
      capabilities: ['air-quality-sensor'],
    })
    matterNodes.setNodes('b1', [snapshot(false)])
    const status = fx.device.runtimeState.getCapState<Status>('device-status')
    expect(status).toMatchObject({ online: false })
    expect(status?.unknown).toBeUndefined()
  })
})

describe('a controller that goes away takes its devices offline', () => {
  it('sets every device of the fabric to offline, never leaves a stale true', () => {
    const marks: boolean[] = []
    const dev: OfflineTarget = {
      online: true,
      config: { get: (k: string) => (k === 'system' ? 'matter' : 'b1') },
      markOnline: (v) => marks.push(v),
    }
    expect(setBrokerDevicesOnline([dev], 'b1', false)).toBe(1)
    expect(marks).toEqual([false])
  })
})
