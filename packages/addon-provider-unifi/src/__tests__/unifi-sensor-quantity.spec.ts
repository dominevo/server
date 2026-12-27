/**
 * A UniFi numeric sensor child declares its quantity on `SourceInfo` (D944), and does so on every
 * construction, so a device adopted before the quantity existed picks it up on restore.
 */
import { DeviceType } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { UnifiFeatureDevice } from '../devices/unifi-feature-device.js'
import { featureContext } from './unifi-feature-context.js'

const rig = (metric: string, sourceInfo: Record<string, unknown>) =>
  featureContext({
    type: DeviceType.Sensor,
    persistedConfig: { kind: 'sensor', integrationId: 'u1', infraNativeId: 'd1', metric },
    metadata: { sourceInfo },
  })

const STALE = { id: 'u1:d1:sensor:uptime', system: 'unifi', raw: { marker: 'kept' } }

describe('UnifiFeatureDevice sensor quantity', () => {
  it('an existing uptime sensor is updated to duration on restore, keeping what it had', async () => {
    const { ctx, setMetadata } = rig('uptime', STALE)
    const device = new UnifiFeatureDevice(ctx)
    await vi.waitFor(() => expect(setMetadata).toHaveBeenCalled())
    expect(device.sourceInfo.quantity).toBe('duration')
    expect(device.sourceInfo.raw).toEqual({ marker: 'kept' })
  })

  it('cpu utilisation is a percentage, clients a count', async () => {
    const cpu = new UnifiFeatureDevice(rig('cpu_utilization', STALE).ctx)
    const clients = new UnifiFeatureDevice(rig('clients', STALE).ctx)
    await vi.waitFor(() => expect(cpu.sourceInfo.quantity).toBe('percentage'))
    await vi.waitFor(() => expect(clients.sourceInfo.quantity).toBe('count'))
  })
})
