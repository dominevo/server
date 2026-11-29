/**
 * The edit dialog of a HomeKit bridge shows ONE pairing QR and the setup code once, both from the
 * `setup` block of `getStatus`. The QR is the BRIDGE's, not the first camera's (scanning the old one
 * paired a camera instead of the bridge), and the instance form carries neither.
 */
import { describe, expect, it } from 'vitest'
import type { BridgeHost } from '../bridge-host.js'
import { BridgeInstance } from '../bridge-instance.js'
import { ExportHapAddon } from '../hap-export.addon.js'
import type { Mapper } from '../mappers/types.js'

class TestAddon extends ExportHapAddon {
  override get ctx() {
    const logger = {
      info: () => {},
      warn: () => {},
      debug: () => {},
      error: () => {},
      withTags: () => logger,
    }
    return { logger } as unknown as ExportHapAddon['ctx']
  }

  add(inst: BridgeInstance): void {
    this.bridges.set(inst.id, inst)
  }

  provider() {
    return this.buildExportProvider()
  }

  form(id: string | null) {
    return this.bridgeForm(id)
  }
}

function bridge(): BridgeInstance {
  const host = {
    accessory: { setupURI: () => 'X-HM://BRIDGE' },
    dispose: async () => {},
    holds: () => false,
  } as unknown as BridgeHost
  const inst = new BridgeInstance(
    'hap-b1',
    'Home',
    { username: 'AA:BB:CC:DD:EE:FF', uuid: 'uuid-b1', pincode: '031-45-154' },
    host,
    {
      name: 'HomeKit exposure',
      devices: [
        { deviceId: '7', displayName: 'Daniel', mapperKind: 'camera' as const, addedAt: 0 },
      ],
      actions: [],
    },
  )
  const camera = { setupURI: () => 'X-HM://CAMERA-DANIEL' }
  inst.exposed.set('7', {
    accessory: camera,
    accessories: [camera],
    dispose: async () => {},
  } as unknown as Mapper)
  return inst
}

describe('the HomeKit setup block', () => {
  it('carries the bridge QR, never a camera one, and the code once', async () => {
    const addon = new TestAddon()
    addon.add(bridge())
    const { setup } = await addon.provider().getStatus({ instanceId: 'hap-b1' })
    expect(setup?.qr).toBe('X-HM://BRIDGE')
    expect(setup?.fields).toEqual([{ label: 'Setup code', value: '031-45-154' }])
    expect(setup?.note).toMatch(/camera/)
  })

  it('leaves the instance form without a second QR or code', () => {
    const addon = new TestAddon()
    addon.add(bridge())
    const types = addon
      .form('hap-b1')
      .sections.flatMap((s) => s.fields)
      .map((f) => f.type)
    expect(types).not.toContain('qr-code')
    expect(types).not.toContain('info')
  })
})
