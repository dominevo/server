import { afterEach, describe, expect, it, vi } from 'vitest'
import { adoptCameras, configureCameraScan } from '../mcp/configure-camera-adopt.js'
import { READBACK_WAIT_MS } from '../mcp/configure-camera-landing.js'
import { ADDRESSES, dryRunOf, gatedHub, writes } from './configure-fixtures.js'

const garage = {
  stableId: 'mac-aa',
  type: 'camera',
  suggestedName: 'Garage',
  prefilledConfig: { host: '192.0.2.10' },
}
const needsKey = {
  stableId: 'mac-bb',
  type: 'camera',
  suggestedName: 'Porch',
  prefilledConfig: { host: '192.0.2.11' },
  needsParams: ['encryptionKey', 'pairingCode'],
}
const owned = {
  stableId: 'mac-cc',
  type: 'camera',
  suggestedName: 'Yard',
  prefilledConfig: {},
  alreadyOnboarded: true,
  onboardedDeviceId: 7,
  onboardedName: 'Yard cam',
}
const hubSetup = {
  stableId: 'hub-1',
  type: 'hub',
  suggestedName: 'Home Hub',
  prefilledConfig: { host: '192.0.2.20', setupIntegration: true },
}

const base = (extra: { [path: string]: unknown } = {}): { [path: string]: unknown } => ({
  'deviceManager.discoverAllProviders': {
    groups: [
      {
        addonId: 'provider-reolink',
        label: 'Reolink',
        candidates: [garage, needsKey, owned, hubSetup],
        error: null,
      },
      {
        addonId: 'provider-onvif',
        label: 'ONVIF',
        candidates: [],
        error: 'timeout',
      },
    ],
  },
  'deviceManager.previewDeviceOwner': {
    kind: 'integration',
    integrationId: 'int-reolink',
    name: 'Reolink - Home',
  },
  'integrations.listByAddon': [{ id: 'int-reolink', name: 'Reolink - Home' }],
  'integrationInstances.describe': {
    kinds: [{ id: 'reolink', functionCap: 'device-provider' }],
  },
  'localNetwork.getAddresses': ADDRESSES,
  ...extra,
})

/** Run a call whose read-back waits once, without waiting for real. */
async function settled<T>(call: Promise<T>): Promise<T> {
  await vi.advanceTimersByTimeAsync(READBACK_WAIT_MS)
  return call
}

const id = (stableId: string): string => `provider-reolink::${stableId}`

describe('configure_camera_scan', () => {
  it('lists provider, landing, needs and blocked reasons; names only, never values', async () => {
    const hub = gatedHub(base())
    const out = await configureCameraScan(hub.ctx)
    if (out.status !== 'ok') throw new Error('expected ok')
    const by = (s: string) => out.candidates?.find((c) => c.stableId === s)
    expect(by('mac-aa')).toMatchObject({
      candidateId: id('mac-aa'),
      provider: { addonId: 'provider-reolink', label: 'Reolink' },
      path: 'adopt-device',
      lands: { integrationId: 'int-reolink' },
      selectable: true,
      blockedReason: null,
      needsParams: [],
    })
    expect(by('mac-bb')).toMatchObject({
      needsParams: ['encryptionKey', 'pairingCode'],
      needsSecret: true,
    })
    expect(by('mac-cc')).toMatchObject({ selectable: false })
    expect(by('mac-cc')?.blockedReason).toContain('Yard cam')
    expect(by('hub-1')).toMatchObject({
      path: 'create-integration',
      lands: { createsIntegration: true },
    })
    expect(out.providerErrors).toEqual([{ addonId: 'provider-onvif', error: 'timeout' }])
    expect(JSON.stringify(out)).not.toContain('192.0.2.10')
    expect(writes(hub.calls).every((c) => c.path === 'deviceManager.discoverAllProviders')).toBe(
      true,
    )
  })
})

describe('configure_camera_scan multiLens', () => {
  const scanWith = async (candidate: { [key: string]: unknown }) => {
    const hub = gatedHub(
      base({
        'deviceManager.discoverAllProviders': {
          groups: [
            { addonId: 'provider-reolink', label: 'Reolink', candidates: [candidate], error: null },
          ],
        },
      }),
    )
    const out = await configureCameraScan(hub.ctx)
    if (out.status !== 'ok') throw new Error('expected ok')
    return out.candidates?.[0]
  }

  it('surfaces multiLens with a hint only when true', async () => {
    const lens = await scanWith({ ...garage, multiLens: true })
    expect(lens).toMatchObject({ multiLens: true })
    expect(lens?.multiLensHint).toContain('own camera')
    const plain = await scanWith(garage)
    expect(plain).not.toHaveProperty('multiLens')
    expect(plain).not.toHaveProperty('multiLensHint')
    const off = await scanWith({ ...garage, multiLens: false })
    expect(off).not.toHaveProperty('multiLens')
  })
})

describe('which needsParams are secrets', () => {
  const formOf = (fields: readonly { key: string; secret?: boolean }[]) => ({
    sections: [
      {
        id: 's',
        fields: fields.map((f) => ({
          type: 'text',
          key: f.key,
          label: f.key,
          ...(f.secret === true ? { secret: true } : {}),
        })),
      },
    ],
  })
  const withNeeds = (needsParams: readonly string[], form: unknown) =>
    gatedHub(
      base({
        'deviceManager.discoverAllProviders': {
          groups: [
            {
              addonId: 'provider-reolink',
              label: 'Reolink',
              candidates: [{ ...garage, needsParams }],
              error: null,
            },
          ],
        },
        'deviceManager.getCreationSchema': form,
      }),
    )
  const scanOf = async (hub: ReturnType<typeof gatedHub>) => {
    const out = await configureCameraScan(hub.ctx)
    if (out.status !== 'ok') throw new Error('expected ok')
    return out.candidates?.[0]
  }

  it('the creation schema decides: an oddly named secret is one', async () => {
    const hub = withNeeds(['zebra'], formOf([{ key: 'zebra', secret: true }]))
    expect(await scanOf(hub)).toMatchObject({
      needsSecret: true,
      needsParams: ['zebra'],
    })
  })

  it('a name that looks like a secret but the schema says is plain is not one', async () => {
    const hub = withNeeds(
      ['keyframe', 'postcode'],
      formOf([{ key: 'keyframe' }, { key: 'postcode' }]),
    )
    expect(await scanOf(hub)).toMatchObject({ needsSecret: false })
  })

  it('a name the form lacks falls back to the name heuristic', async () => {
    const hub = withNeeds(['apiToken'], formOf([{ key: 'host' }]))
    expect(await scanOf(hub)).toMatchObject({ needsSecret: true })
  })

  it('a candidate that needs a secret sends ALL its params to the admin UI', async () => {
    const hub = withNeeds(
      ['username', 'zebra'],
      formOf([{ key: 'username' }, { key: 'zebra', secret: true }]),
    )
    const args = { candidateIds: [id('mac-aa')] }
    const dry = dryRunOf(await adoptCameras(hub.ctx, args, undefined))
    expect(JSON.stringify(dry.describe)).toContain('"status":"needs-secret"')
    const done = await adoptCameras(hub.ctx, args, dry.token)
    const text = JSON.stringify(done)
    expect(text).not.toContain('manual')
    expect(text).toContain('integrations/provider-reolink')
    expect(text).toContain('"params":["username","zebra"]')
  })
})

describe('configure_camera_adopt', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('adopts into the existing integration and reads the device back', async () => {
    const hub = gatedHub(
      base({
        'deviceManager.adoptDevice': {
          id: 31,
          name: 'Garage',
          integration: { id: 'int-reolink', name: 'Reolink - Home', created: false },
        },
        'deviceManager.listAll': [{ id: 31, name: 'Garage' }],
      }),
    )
    const args = { candidateIds: [id('mac-aa')] }
    const dry = dryRunOf(await adoptCameras(hub.ctx, args, undefined))
    expect(writes(hub.calls).every((c) => c.path === 'deviceManager.discoverAllProviders')).toBe(
      true,
    )
    const done = await adoptCameras(hub.ctx, args, dry.token)
    const adopt = hub.calls.find((c) => c.path === 'deviceManager.adoptDevice')
    expect(adopt?.input).toMatchObject({ addonId: 'provider-reolink' })
    expect(adopt?.input).not.toHaveProperty('integrationId')
    expect(done).toMatchObject({
      status: 'executed',
      result: {
        adopted: 1,
        requested: 1,
        results: [
          {
            status: 'adopted',
            deviceId: 31,
            verified: true,
            integrationId: 'int-reolink',
          },
        ],
      },
    })
  })

  it('says not-found-after-adopt when the device list does not show the device', async () => {
    const hub = gatedHub(
      base({
        'deviceManager.adoptDevice': { id: 31, name: 'Garage' },
        'deviceManager.listAll': [],
      }),
    )
    const args = { candidateIds: [id('mac-aa')] }
    const dry = dryRunOf(await adoptCameras(hub.ctx, args, undefined))
    const done = await adoptCameras(hub.ctx, args, dry.token)
    expect(done).toMatchObject({
      result: {
        adopted: 0,
        results: [{ status: 'not-found-after-adopt', verified: false }],
      },
    })
  })

  it('reads the device list once more after a short wait: a device that registers late is adopted', async () => {
    // read 1 is the count before the batch, 2 and 3 the read-back (the second after the wait), 4 the count after
    let reads = 0
    const hub = gatedHub(
      base({
        'deviceManager.adoptDevice': { id: 31, name: 'Garage' },
        'deviceManager.listAll': () => {
          reads += 1
          return reads <= 2 ? [] : [{ id: 31, name: 'Garage' }]
        },
      }),
    )
    const args = { candidateIds: [id('mac-aa')] }
    const dry = dryRunOf(await adoptCameras(hub.ctx, args, undefined))
    vi.useFakeTimers()
    const done = await settled(adoptCameras(hub.ctx, args, dry.token))
    expect(done).toMatchObject({
      result: { adopted: 1, results: [{ status: 'adopted', verified: true }] },
    })
    expect(reads).toBe(4)
  })

  it('reports each of six candidates on its own: one adopted, the rest named with a reason', async () => {
    const fail = new Error('port 9000 refused')
    let n = 0
    const hub = gatedHub(
      base({
        'deviceManager.adoptDevice': () => {
          n += 1
          if (n === 1) return { id: 31, name: 'Garage' }
          throw fail
        },
        'deviceManager.listAll': [{ id: 31, name: 'Garage' }],
      }),
    )
    const args = {
      candidateIds: [id('mac-aa'), id('mac-bb'), id('mac-cc'), id('mac-zz'), id('mac-aa')],
    }
    const dry = dryRunOf(await adoptCameras(hub.ctx, args, undefined))
    const done = await adoptCameras(hub.ctx, args, dry.token)
    if (done.status !== 'executed') throw new Error('expected executed')
    const text = JSON.stringify(done.result)
    expect(done.result).toMatchObject({ adopted: 1, requested: 5 })
    expect(text).toContain('"status":"needs-secret"')
    expect(text).toContain('"status":"blocked"')
    expect(text).toContain('"status":"not-found"')
    expect(text).toContain('port 9000 refused')
    expect(text).toContain('"adminUi":"https://hub.example.test/integrations/provider-reolink"')
  })

  it('sets an integration candidate up with createInstance and reads the integration back', async () => {
    const hub = gatedHub(
      base({
        'integrationInstances.createInstance': { id: 'int-hub' },
        'integrations.listByAddon': [{ id: 'int-reolink', name: 'Reolink - Home' }],
      }),
    )
    const args = { candidateIds: [id('hub-1')] }
    const dry = dryRunOf(await adoptCameras(hub.ctx, args, undefined))
    vi.useFakeTimers()
    const done = await settled(adoptCameras(hub.ctx, args, dry.token))
    const create = hub.calls.find((c) => c.path === 'integrationInstances.createInstance')
    expect(create?.input).toMatchObject({
      addonId: 'provider-reolink',
      kind: 'reolink',
      originStableId: 'hub-1',
      values: { host: '192.0.2.20' },
    })
    expect(JSON.stringify(create?.input)).not.toContain('setupIntegration')
    expect(done).toMatchObject({
      result: {
        adopted: 0,
        results: [{ status: 'not-found-after-adopt', integrationId: 'int-hub' }],
      },
    })
  })

  it('an integration candidate is integration-created, with its integrationId, never adopted', async () => {
    const hub = gatedHub(
      base({
        'integrationInstances.createInstance': { id: 'int-hub' },
        'integrations.listByAddon': [
          { id: 'int-reolink', name: 'Reolink - Home' },
          { id: 'int-hub', name: 'Reolink - Home 2' },
        ],
      }),
    )
    const args = { candidateIds: [id('hub-1')] }
    const dry = dryRunOf(await adoptCameras(hub.ctx, args, undefined))
    const done = await adoptCameras(hub.ctx, args, dry.token)
    expect(done).toMatchObject({
      result: {
        adopted: 0,
        integrationsCreated: 1,
        results: [{ status: 'integration-created', integrationId: 'int-hub', verified: true }],
      },
    })
  })

  it('a candidate the hub refuses an integration is skipped at preview with the reason', async () => {
    const hub = gatedHub(
      base({ 'deviceManager.previewDeviceOwner': new Error('the integration is switched off') }),
    )
    const dry = dryRunOf(await adoptCameras(hub.ctx, { candidateIds: [id('mac-aa')] }, undefined))
    expect(dry.token).toBeUndefined()
    expect(dry.describe).toMatchObject({ willAdopt: [], skipped: [{ status: 'blocked' }] })
    expect(JSON.stringify(dry.describe)).toContain('the integration is switched off')
  })

  it('passes the integration the caller names to the preview and to the adopt', async () => {
    const hub = gatedHub(
      base({
        'deviceManager.adoptDevice': { id: 31, name: 'Garage' },
        'deviceManager.listAll': [{ id: 31, name: 'Garage' }],
      }),
    )
    const args = { candidateIds: [id('mac-aa')], integrationId: 'int-b' }
    const dry = dryRunOf(await adoptCameras(hub.ctx, args, undefined))
    await adoptCameras(hub.ctx, args, dry.token)
    for (const path of ['deviceManager.previewDeviceOwner', 'deviceManager.adoptDevice']) {
      expect(hub.calls.findLast((c) => c.path === path)?.input).toMatchObject({
        integrationId: 'int-b',
      })
    }
  })

  it('creates no integration itself when the provider has none: the hub does, and says which', async () => {
    const hub = gatedHub(
      base({
        'deviceManager.previewDeviceOwner': { kind: 'create', name: 'Reolink - Home' },
        'deviceManager.adoptDevice': {
          id: 31,
          name: 'Garage',
          integration: { id: 'int-new', name: 'Reolink - Home', created: true },
        },
        'deviceManager.listAll': [{ id: 31, name: 'Garage' }],
      }),
    )
    const args = { candidateIds: [id('mac-aa')] }
    const dry = dryRunOf(await adoptCameras(hub.ctx, args, undefined))
    const done = await adoptCameras(hub.ctx, args, dry.token)
    expect(hub.calls.map((c) => c.path)).not.toContain('integrationInstances.createInstance')
    expect(hub.calls.find((c) => c.path === 'deviceManager.adoptDevice')?.input).not.toHaveProperty(
      'integrationId',
    )
    expect(done).toMatchObject({ result: { results: [{ integrationId: 'int-new' }] } })
  })

  it('a manual add goes through createDevice and answers the integration the hub put it in', async () => {
    const form = {
      sections: [
        {
          id: 's',
          fields: [{ type: 'text', key: 'host', label: 'Host', required: true }],
        },
      ],
    }
    const hub = gatedHub(
      base({
        'addons.list': [
          {
            manifest: {
              id: 'provider-reolink',
              name: 'Reolink',
              packageName: '@dominevo/addon-provider-reolink',
              packageVersion: '1.0.0',
              capabilities: ['device-provider'],
            },
          },
        ],
        'deviceManager.discoveryProviders': { providers: [] },
        'deviceManager.getCreationSchema': form,
        'deviceManager.createDevice': {
          id: 40,
          name: 'Hand',
          stableId: 's',
          integration: { id: 'int-reolink', name: 'Reolink - Home', created: false },
        },
        'deviceManager.listAll': [{ id: 40, name: 'Hand' }],
      }),
    )
    const args = {
      manual: { addonId: 'provider-reolink', config: { host: '192.0.2.50' } },
    }
    const dry = dryRunOf(await adoptCameras(hub.ctx, args, undefined))
    const done = await adoptCameras(hub.ctx, args, dry.token)
    expect(
      hub.calls.find((c) => c.path === 'deviceManager.createDevice')?.input,
    ).not.toHaveProperty('integrationId')
    expect(done).toMatchObject({
      result: {
        adopted: 1,
        results: [{ status: 'adopted', verified: true, integrationId: 'int-reolink' }],
      },
    })
  })

  it('a manual add that still needs its password says so in the preview and in the result', async () => {
    const form = {
      sections: [
        {
          id: 's',
          fields: [
            { type: 'text', key: 'host', label: 'Host', required: true },
            {
              type: 'password',
              key: 'password',
              label: 'Password',
              required: true,
            },
          ],
        },
      ],
    }
    const hub = gatedHub(
      base({
        'addons.list': [
          {
            manifest: {
              id: 'provider-reolink',
              name: 'Reolink',
              packageName: '@dominevo/addon-provider-reolink',
              packageVersion: '1.0.0',
              capabilities: ['device-provider'],
            },
          },
        ],
        'deviceManager.discoveryProviders': { providers: [] },
        'deviceManager.getCreationSchema': form,
        'deviceManager.createDevice': { id: 40, name: 'Hand', stableId: 's' },
        'deviceManager.listAll': [{ id: 40, name: 'Hand' }],
      }),
    )
    const args = {
      manual: { addonId: 'provider-reolink', config: { host: '192.0.2.50' } },
    }
    const dry = dryRunOf(await adoptCameras(hub.ctx, args, undefined))
    expect(JSON.stringify(dry.describe)).toContain('"field":"password"')
    const done = await adoptCameras(hub.ctx, args, dry.token)
    expect(done).toMatchObject({
      result: {
        results: [
          {
            status: 'adopted',
            adminUi: 'https://hub.example.test/integrations/provider-reolink',
            incompleteUntilSecretSet: [{ status: 'secret-required', field: 'password' }],
          },
        ],
      },
    })
  })

  it('refuses both inputs together and neither', async () => {
    const hub = gatedHub(base())
    const both = await adoptCameras(
      hub.ctx,
      { candidateIds: [id('mac-aa')], manual: { addonId: 'x', config: {} } },
      undefined,
    )
    expect(dryRunOf(both).token).toBeUndefined()
    expect(dryRunOf(await adoptCameras(hub.ctx, {}, undefined)).token).toBeUndefined()
  })
})
