import { describe, expect, it } from 'vitest'
import { exportSet, HA_GUIDE, readExports } from '../mcp/configure-exports.js'
import { withWrites } from './configure-gate-ctx.js'
import { fakeHub } from './ops-fake-hub.js'

const QR = 'HAP-QR-PAYLOAD-X-HM://secret'
const SETUP_CODE = '031-45-154'

interface Pin {
  readonly addonId?: string
  readonly instanceId?: string
}

const INSTANCES: Record<string, readonly object[]> = {
  'homeassistant-export': [{ instanceId: 'ha_001', name: 'Home', enabled: true }],
  'export-alexa': [
    { instanceId: 'alexa-skill-1a2b3c4d', name: 'Main skill', enabled: true },
    { instanceId: 'alexa-skill-5e6f7a8b', name: 'Guest skill', enabled: true },
    { instanceId: 'alexa-skill-9c0d1e2f', name: 'Old skill', enabled: false },
  ],
}
const EXPOSED: Record<string, readonly object[]> = {
  ha_001: [{ deviceId: '587' }],
  'alexa-skill-1a2b3c4d': [{ deviceId: '587' }, { deviceId: '900', exposedName: 'Hall light' }],
  'alexa-skill-5e6f7a8b': [],
}

const reads = {
  'addons.listCapabilityProviders': [
    { addonId: 'homeassistant-export' },
    { addonId: 'export-alexa' },
  ],
  'deviceManager.listAll': [
    { id: 587, name: 'Porch', type: 'camera' },
    { id: 12, name: 'Garage', type: 'camera' },
    { id: 900, name: 'Hall', type: 'light' },
    { id: 901, name: 'Weather station', type: 'sensor' },
  ],
  'deviceExport.getStatus': (input: Pin) => ({
    linkState: input.instanceId === 'alexa-skill-1a2b3c4d' ? 'linked' : 'unlinked',
    exposedDeviceCount: (EXPOSED[input.instanceId ?? ''] ?? []).length,
    setup: {
      qr: QR,
      fields: [{ label: 'Setup code', value: SETUP_CODE }],
      note: 'scan',
    },
  }),
  'deviceExport.listExposedDevices': (input: Pin) => EXPOSED[input.instanceId ?? ''] ?? [],
  'deviceExport.listInstances': (input: Pin) => INSTANCES[input.addonId ?? ''] ?? [],
  'deviceExport.listSupportedDeviceKinds': () => ['camera', 'light'],
  'deviceExport.exposeDevice': undefined,
  'deviceExport.unexposeDevice': undefined,
}

describe('configure_exports', () => {
  it('lists each exporter with its instances and devices of any kind, and never the pairing block', async () => {
    const { ctx } = fakeHub(reads)
    const out = await readExports(ctx, {})
    const body = JSON.stringify(out)
    expect(body).not.toContain(QR)
    expect(body).not.toContain(SETUP_CODE)
    expect(out).toMatchObject({
      exporters: [
        {
          addonId: 'homeassistant-export',
          supportedKinds: ['camera', 'light'],
          instances: [
            {
              instanceId: 'ha_001',
              enabled: true,
              linkState: 'unlinked',
              exposedDeviceCount: 1,
              devices: [{ deviceId: 587, name: 'Porch' }],
            },
          ],
        },
        {
          addonId: 'export-alexa',
          instances: [
            {
              instanceId: 'alexa-skill-1a2b3c4d',
              name: 'Main skill',
              linkState: 'linked',
              exposedDeviceCount: 2,
              devices: [
                { deviceId: 587, name: 'Porch' },
                { deviceId: 900, name: 'Hall', exposedAs: 'Hall light' },
              ],
            },
            { instanceId: 'alexa-skill-5e6f7a8b', devices: [] },
            { instanceId: 'alexa-skill-9c0d1e2f', enabled: false, devices: [] },
          ],
        },
      ],
    })
  })

  it('does not query a disabled instance', async () => {
    const { ctx, calls } = fakeHub(reads)
    await readExports(ctx, {})
    const asked = calls
      .filter((c) => c.path === 'deviceExport.getStatus')
      .map((c) => (c.input as Pin).instanceId)
    expect(asked).not.toContain('alexa-skill-9c0d1e2f')
  })
})

describe('configure_export_set', () => {
  const run = async (a: object, token?: string) => {
    const { ctx, calls } = fakeHub(reads)
    const w = withWrites(ctx)
    const args = { addonId: 'homeassistant-export', deviceId: 587, exposed: false, ...a }
    const preview = await exportSet(w, args, undefined)
    return { w, calls, args, preview, token }
  }

  it('hides an exposed device through unexposeDevice with a string device id, on the named instance', async () => {
    const { w, calls, args, preview } = await run({ instanceId: 'ha_001' })
    if (preview.status !== 'dry-run') throw new Error(JSON.stringify(preview))
    await exportSet(w, args, preview.confirm_token)
    expect(calls.find((c) => c.path === 'deviceExport.unexposeDevice')?.input).toEqual({
      addonId: 'homeassistant-export',
      instanceId: 'ha_001',
      deviceId: '587',
    })
  })

  it('shows a light, not only a camera, on the instance it names', async () => {
    const { w, calls, args, preview } = await run({
      addonId: 'export-alexa',
      instanceId: 'alexa-skill-5e6f7a8b',
      deviceId: 900,
      exposed: true,
    })
    if (preview.status !== 'dry-run') throw new Error(JSON.stringify(preview))
    expect(JSON.stringify(preview)).toContain('Guest skill')
    await exportSet(w, args, preview.confirm_token)
    expect(calls.filter((c) => c.path === 'deviceExport.exposeDevice')).toHaveLength(1)
    expect(calls.find((c) => c.path === 'deviceExport.exposeDevice')?.input).toEqual({
      addonId: 'export-alexa',
      instanceId: 'alexa-skill-5e6f7a8b',
      deviceId: '900',
    })
  })

  it('refuses a no-op, an unknown exporter, an unsupported kind, and an instance it must be told', async () => {
    const { ctx } = fakeHub(reads)
    const w = withWrites(ctx)
    const text = async (a: object): Promise<string> =>
      JSON.stringify(
        await exportSet(
          w,
          { addonId: 'homeassistant-export', deviceId: 587, exposed: true, ...a },
          undefined,
        ),
      )
    expect(await text({ instanceId: 'ha_001' })).toMatch(/already shown/)
    expect(await text({ addonId: 'nope' })).toMatch(/is not an exporter/)
    expect(await text({ deviceId: 901 })).toMatch(/cannot show a sensor/)
    expect(await text({ deviceId: 9999 })).toMatch(/is not on this hub/)
    // no instanceId: the candidates, never a token, even for the sole instance
    const noId = await text({ addonId: 'export-alexa', deviceId: 900, exposed: true })
    expect(noId).toMatch(/call again with instanceId/)
    expect(noId).toMatch(/alexa-skill-1a2b3c4d/)
    expect(noId).not.toMatch(/confirm_token/)
    expect(
      await text({ addonId: 'export-alexa', instanceId: 'alexa-skill-9c0d1e2f', deviceId: 900 }),
    ).toMatch(/is disabled/)
    expect(await text({ addonId: 'export-alexa', instanceId: 'nope', deviceId: 900 })).toMatch(
      /no instance .{1,2}nope/,
    )
  })

  it('an omitted instanceId mints no token, even when the exporter has a sole instance', async () => {
    const { calls, preview } = await run({ exposed: false })
    expect(JSON.stringify(preview)).toMatch(/ha_001/)
    expect(JSON.stringify(preview)).not.toMatch(/confirm_token/)
    expect(
      calls.some((c) => c.path.endsWith('exposeDevice') || c.path.endsWith('unexposeDevice')),
    ).toBe(false)
  })

  it('a token for one instance writes nothing when that instance is replaced before the confirm', async () => {
    const live: Record<string, readonly object[]> = {
      'homeassistant-export': [{ instanceId: 'ha_001', name: 'Home', enabled: true }],
    }
    const { ctx, calls } = fakeHub({
      ...reads,
      'deviceExport.listInstances': (input: Pin) => live[input.addonId ?? ''] ?? [],
    })
    const w = withWrites(ctx)
    const args = {
      addonId: 'homeassistant-export',
      instanceId: 'ha_001',
      deviceId: 587,
      exposed: false,
    }
    const preview = await exportSet(w, args, undefined)
    if (preview.status !== 'dry-run') throw new Error(JSON.stringify(preview))
    live['homeassistant-export'] = [{ instanceId: 'ha_002', name: 'Other', enabled: true }]
    await exportSet(w, args, preview.confirm_token).catch(() => undefined)
    expect(
      calls.filter((c) => c.path.endsWith('exposeDevice') || c.path.endsWith('unexposeDevice')),
    ).toEqual([])
  })
})

describe('configure_ha_guide', () => {
  it('names HACS and says the distribution may change, in neutral wording', () => {
    const body = HA_GUIDE.join('\n')
    expect(body).toMatch(/HACS/)
    expect(body).toMatch(/may change/)
    expect(body).toMatch(/current Home Assistant and HACS documentation/)
  })
})
