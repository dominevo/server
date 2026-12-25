import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  addCamera,
  configureCameraDiscover,
  configureCameraProviders,
} from '../mcp/configure-cameras.js'
import { READBACK_WAIT_MS } from '../mcp/configure-camera-landing.js'
import { ADDRESSES, asProtectedTier, dryRunOf, gatedHub, writes } from './configure-fixtures.js'

const reolinkForm = {
  sections: [
    {
      id: 'identity',
      fields: [{ type: 'text', key: 'name', label: 'Name', required: true }],
    },
    {
      id: 'credentials',
      fields: [
        { type: 'text', key: 'username', label: 'Username', required: true },
        {
          type: 'password',
          key: 'password',
          label: 'Password',
          required: true,
        },
      ],
    },
    {
      id: 'connection',
      fields: [
        {
          type: 'select',
          key: 'transport',
          label: 'Connection mode',
          options: [{ value: 'auto' }, { value: 'tcp' }, { value: 'udp' }],
        },
        { type: 'probe', key: 'host', label: 'Host', required: true },
      ],
    },
  ],
}

const answers = (extra: { [path: string]: unknown } = {}): { [path: string]: unknown } => ({
  'addons.list': [
    {
      manifest: {
        id: 'provider-reolink',
        name: 'Reolink',
        description: 'Native Baichuan protocol connection to Reolink cameras',
        packageName: '@dominevo/addon-provider-reolink',
        packageVersion: '1.2.213',
        capabilities: [{ name: 'device-provider' }, { name: 'stream-params' }],
      },
    },
    {
      manifest: {
        id: 'sqlite-settings',
        packageName: '@dominevo/server',
        packageVersion: '1.2.523',
        capabilities: ['storage-provider'],
      },
    },
  ],
  'deviceManager.discoveryProviders': {
    providers: [{ addonId: 'provider-reolink', label: 'Reolink' }],
  },
  'addons.searchAvailable': [
    {
      name: '@dominevo/addon-provider-reolink',
      version: '1.2.213',
      description: 'Reolink',
      keywords: ['reolink'],
      installed: true,
      capabilities: ['device-provider'],
    },
    {
      name: '@dominevo/addon-provider-amcrest',
      version: '0.2.162',
      description: 'Amcrest/Dahua camera device provider addon',
      keywords: ['amcrest', 'dahua', 'camera'],
      installed: false,
      capabilities: ['device-provider'],
    },
  ],
  'deviceManager.getCreationSchema': reolinkForm,
  'deviceManager.previewDeviceOwner': {
    kind: 'integration',
    integrationId: 'int-reolink',
    name: 'Reolink - Home',
  },
  'deviceManager.listAll': [{ id: 42, name: 'Garage' }],
  'localNetwork.getAddresses': ADDRESSES,
  ...extra,
})

describe('configure_camera_providers', () => {
  it('lists the installed device providers and, separately, the uninstalled ones', async () => {
    const { ctx } = gatedHub(answers())
    const out = await configureCameraProviders(ctx, undefined)
    if (out.status !== 'ok') throw new Error('expected ok')
    expect(out.installed?.map((p) => p.addonId)).toEqual(['provider-reolink'])
    expect(out.installed?.[0]).toMatchObject({ discovery: true })
    expect(out.available?.map((p) => p.packageName)).toEqual(['@dominevo/addon-provider-amcrest'])
  })

  it('a brand nothing matches is unsupported with the support pointer', async () => {
    const { ctx } = gatedHub(answers())
    const out = await configureCameraProviders(ctx, 'Zorblax')
    expect(out).toMatchObject({
      status: 'unsupported',
      hint: 'use support_diagnose_camera / support_draft_issue',
    })
    const hit = await configureCameraProviders(ctx, 'Dahua camera')
    if (hit.status !== 'ok') throw new Error('expected ok')
    expect(hit.available?.map((p) => p.packageName)).toEqual(['@dominevo/addon-provider-amcrest'])
  })
})

describe('configure_camera_discover', () => {
  it('lists candidates with non-secret fields only', async () => {
    const { ctx, calls } = gatedHub(
      answers({
        'deviceManager.discoverProvider': {
          candidates: [
            {
              stableId: 'cam-1',
              type: 'camera',
              suggestedName: 'Garage',
              prefilledConfig: {
                host: '192.0.2.10',
                password: 'leaked-by-provider',
              },
            },
          ],
        },
      }),
    )
    const out = await configureCameraDiscover(ctx, {
      addonId: 'provider-reolink',
    })
    if (out.status !== 'ok') throw new Error('expected ok')
    expect(out.candidates?.[0]?.config).toEqual({ host: '192.0.2.10' })
    expect(out.candidates?.[0]?.secrets).toEqual({ password: 'set' })
    expect(JSON.stringify(out)).not.toContain('leaked-by-provider')
    expect(calls.some((c) => c.path === 'deviceManager.discoverProvider')).toBe(true)
  })

  it('refuses a credential in params and an unknown provider', async () => {
    const hub = gatedHub(answers({ 'deviceManager.discoverProvider': { candidates: [] } }))
    const secret = await configureCameraDiscover(hub.ctx, {
      addonId: 'provider-reolink',
      params: { password: 'sent-by-model' },
    })
    expect(secret).toMatchObject({ status: 'secret-required' })
    expect(JSON.stringify(secret)).not.toContain('sent-by-model')
    expect(hub.calls.some((c) => c.path === 'deviceManager.discoverProvider')).toBe(false)
    expect(await configureCameraDiscover(hub.ctx, { addonId: 'provider-nope' })).toMatchObject({
      status: 'unsupported',
    })
  })

  it('needs an admin session', async () => {
    const hub = gatedHub(answers())
    const out = await configureCameraDiscover(await asProtectedTier(hub.ctx), {
      addonId: 'provider-reolink',
    })
    expect(out).toMatchObject({ status: 'refused' })
  })
})

describe('configure_camera_add', () => {
  const args = {
    addonId: 'provider-reolink',
    config: {
      name: 'Garage',
      username: 'admin',
      host: '192.0.2.10',
      transport: 'tcp',
    },
  }

  it('previews, then creates with the non-secret fields and hands back the secret step', async () => {
    const hub = gatedHub(
      answers({
        'deviceManager.createDevice': {
          id: 42,
          name: 'Garage',
          stableId: 's',
          integration: { id: 'int-reolink', name: 'Reolink - Home', created: false },
        },
      }),
    )
    const dry = dryRunOf(await addCamera(hub.ctx, args, undefined))
    expect(writes(hub.calls)).toHaveLength(0)
    expect(JSON.stringify(dry.describe)).toContain('"field":"password"')

    const done = await addCamera(hub.ctx, args, dry.token)
    const sent = writes(hub.calls)
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({
      path: 'deviceManager.createDevice',
      input: {
        addonId: 'provider-reolink',
        type: 'camera',
        config: args.config,
      },
    })
    expect(done).toMatchObject({
      status: 'executed',
      result: {
        created: true,
        verified: true,
        integrationId: 'int-reolink',
        deviceId: 42,
        adminUi: 'https://hub.example.test/devices/42',
        incompleteUntilSecretSet: [{ status: 'secret-required', field: 'password' }],
      },
    })
  })

  it('a hub refusal is reported with the admin-UI form, not thrown', async () => {
    const hub = gatedHub(
      answers({
        'deviceManager.createDevice': new Error('password is required'),
      }),
    )
    const dry = dryRunOf(await addCamera(hub.ctx, args, undefined))
    const done = await addCamera(hub.ctx, args, dry.token)
    expect(done).toMatchObject({
      status: 'executed',
      result: {
        created: false,
        error: 'password is required',
        adminUi: 'https://hub.example.test/integrations/provider-reolink',
      },
    })
  })

  it('a password argument is dropped and refused; the value never shows', async () => {
    const hub = gatedHub(answers())
    const out = await addCamera(
      hub.ctx,
      { ...args, config: { ...args.config, password: 'cam-pass-1234' } },
      undefined,
    )
    expect(dryRunOf(out).token).toBeUndefined()
    expect(JSON.stringify(out)).toContain('secret-required')
    expect(JSON.stringify(out)).not.toContain('cam-pass-1234')
    expect(writes(hub.calls)).toHaveLength(0)
  })

  it('validates the form: missing required field, bad option', async () => {
    const hub = gatedHub(answers())
    const missing = JSON.stringify(
      await addCamera(hub.ctx, { addonId: 'provider-reolink', config: { name: 'x' } }, undefined),
    )
    expect(missing).toContain('host')
    const bad = JSON.stringify(
      await addCamera(
        hub.ctx,
        { ...args, config: { ...args.config, transport: 'pigeon' } },
        undefined,
      ),
    )
    expect(bad).toContain('transport')
    expect(bad).not.toContain('confirm_token')
  })

  it('an uninstalled provider and a provider without a manual form are unsupported', async () => {
    const hub = gatedHub(answers({ 'deviceManager.getCreationSchema': null }))
    expect(
      JSON.stringify(
        await addCamera(hub.ctx, { addonId: 'provider-amcrest', config: {} }, undefined),
      ),
    ).toContain('"status":"unsupported"')
    const noForm = JSON.stringify(
      await addCamera(hub.ctx, { addonId: 'provider-reolink', config: {} }, undefined),
    )
    expect(noForm).toContain('"status":"unsupported"')
    expect(noForm).toContain('support_diagnose_camera')
  })

  it('leaves the integration to the hub: the add names none, and the answer says which one it got', async () => {
    const hub = gatedHub(
      answers({
        'deviceManager.previewDeviceOwner': { kind: 'create', name: 'Reolink - Home' },
        'deviceManager.createDevice': {
          id: 42,
          name: 'Garage',
          stableId: 's',
          integration: { id: 'int-new', name: 'Reolink - Home', created: true },
        },
      }),
    )
    const dry = dryRunOf(await addCamera(hub.ctx, args, undefined))
    expect(JSON.stringify(dry.describe)).toContain('createsIntegration')
    const done = await addCamera(hub.ctx, args, dry.token)
    const sent = writes(hub.calls)
    expect(sent.map((c) => c.path)).toEqual(['deviceManager.createDevice'])
    expect(sent[0]?.input).not.toHaveProperty('integrationId')
    expect(done).toMatchObject({ result: { created: true, integrationId: 'int-new' } })
  })

  it('passes the integration the caller names to the preview and to the add', async () => {
    const hub = gatedHub(
      answers({
        'deviceManager.previewDeviceOwner': {
          kind: 'integration',
          integrationId: 'int-b',
          name: 'B',
        },
        'deviceManager.createDevice': { id: 42, name: 'Garage', stableId: 's' },
      }),
    )
    const named = { ...args, integrationId: 'int-b' }
    const dry = dryRunOf(await addCamera(hub.ctx, named, undefined))
    await addCamera(hub.ctx, named, dry.token)
    const asked = hub.calls.find((c) => c.path === 'deviceManager.previewDeviceOwner')
    expect(asked?.input).toMatchObject({ addonId: 'provider-reolink', integrationId: 'int-b' })
    expect(writes(hub.calls)[0]).toMatchObject({ input: { integrationId: 'int-b' } })
  })

  it('does not claim a device the device list does not show', async () => {
    const hub = gatedHub(
      answers({
        'deviceManager.createDevice': { id: 42, name: 'Garage', stableId: 's' },
        'deviceManager.listAll': [],
      }),
    )
    const dry = dryRunOf(await addCamera(hub.ctx, args, undefined))
    vi.useFakeTimers()
    const pending = addCamera(hub.ctx, args, dry.token)
    await vi.advanceTimersByTimeAsync(READBACK_WAIT_MS)
    const done = await pending
    vi.useRealTimers()
    expect(done).toMatchObject({
      status: 'executed',
      result: { created: false, verified: false, deviceId: 42 },
    })
  })

  it('does not add a camera twice: a device with the same host is named and refused', async () => {
    const hub = gatedHub(
      answers({
        'deviceManager.listAll': [{ id: 7, name: 'Garage cam', config: { host: '192.0.2.10' } }],
        'deviceManager.createDevice': { id: 42, name: 'Garage', stableId: 's' },
      }),
    )
    const out = await addCamera(hub.ctx, args, undefined)
    expect(dryRunOf(out).token).toBeUndefined()
    expect(JSON.stringify(out)).toContain('Garage cam')
    expect(JSON.stringify(out)).toContain('not added twice')
    expect(writes(hub.calls)).toHaveLength(0)
  })

  describe('the duplicate guard tells units apart by the provider form', () => {
    const channelForm = {
      sections: [
        {
          id: 'c',
          fields: [
            { type: 'text', key: 'name', label: 'Name', required: true },
            { type: 'text', key: 'host', label: 'Host', required: true },
            { type: 'number', key: 'channel', label: 'Channel' },
            { type: 'text', key: 'serial', label: 'Serial' },
          ],
        },
      ],
    }
    const nvr = { host: '192.0.2.50' }
    const run = async (
      existing: readonly unknown[],
      config: { readonly [key: string]: unknown },
    ) => {
      const hub = gatedHub(
        answers({
          'deviceManager.getCreationSchema': channelForm,
          'deviceManager.listAll': existing,
          'deviceManager.createDevice': { id: 99, name: 'New', stableId: 's' },
        }),
      )
      const out = await addCamera(hub.ctx, { addonId: 'provider-reolink', config }, undefined)
      return JSON.stringify(out)
    }

    it('two channels behind one host are both allowed', async () => {
      const out = await run([{ id: 7, name: 'Ch 1', config: { ...nvr, channel: 1 } }], {
        name: 'Ch 2',
        ...nvr,
        channel: 2,
      })
      expect(out).not.toContain('not added twice')
      expect(out).toContain('confirm_token')
    })

    it('the same host and channel is refused, across every integration of the provider', async () => {
      const out = await run(
        [
          {
            id: 7,
            name: 'Ch 2 elsewhere',
            integrationId: 'int-other',
            config: { ...nvr, channel: 2 },
          },
        ],
        { name: 'Ch 2', ...nvr, channel: 2 },
      )
      expect(out).toContain('Ch 2 elsewhere')
      expect(out).toContain('not added twice')
      expect(out).toContain("all of the provider's integrations")
    })

    it('the same serial is refused even on another host', async () => {
      const out = await run(
        [{ id: 7, name: 'Unit', config: { host: '192.0.2.77', serial: 'ABC123' } }],
        { name: 'Unit again', ...nvr, channel: 0, serial: 'abc123' },
      )
      expect(out).toContain('not added twice')
      expect(out).toContain('serial abc123')
    })

    it('the same host added twice with no discriminator is refused (unset equals unset)', async () => {
      const out = await run([{ id: 7, name: 'Plain', config: nvr }], { name: 'Again', ...nvr })
      expect(out).toContain('not added twice')
    })

    it('a stored channel 0 is not an absent channel', async () => {
      const out = await run([{ id: 7, name: 'Ch 0', config: { ...nvr, channel: 0 } }], {
        name: 'Plain',
        ...nvr,
      })
      expect(out).not.toContain('not added twice')
    })

    describe('what counts as a discriminator is read from whole key segments', () => {
      const portForm = {
        sections: [
          {
            id: 'c',
            fields: [
              { type: 'text', key: 'name', label: 'Name', required: true },
              { type: 'text', key: 'host', label: 'Host', required: true },
              { type: 'number', key: 'rtspPort', label: 'RTSP port' },
              { type: 'text', key: 'streamUrl', label: 'Stream URL' },
            ],
          },
        ],
      }
      const runWith = async (
        existing: readonly unknown[],
        config: { readonly [key: string]: unknown },
        rtspDefault?: number,
      ) => {
        const form =
          rtspDefault === undefined
            ? portForm
            : {
                sections: [
                  {
                    id: 'c',
                    fields: portForm.sections[0].fields.map((f) =>
                      f.key === 'rtspPort' ? { ...f, default: rtspDefault } : f,
                    ),
                  },
                ],
              }
        const hub = gatedHub(
          answers({
            'deviceManager.getCreationSchema': form,
            'deviceManager.listAll': existing,
            'deviceManager.createDevice': { id: 99, name: 'New', stableId: 's' },
          }),
        )
        return JSON.stringify(
          await addCamera(hub.ctx, { addonId: 'provider-reolink', config }, undefined),
        )
      }

      it('two devices on one host differing only by rtspPort are allowed', async () => {
        const out = await runWith([{ id: 7, name: 'A', config: { ...nvr, rtspPort: 554 } }], {
          name: 'B',
          ...nvr,
          rtspPort: 8554,
        })
        expect(out).not.toContain('not added twice')
      })

      it('an unset port counts as the form default: stored 554 equals an unset input', async () => {
        const out = await runWith(
          [{ id: 7, name: 'A', config: { ...nvr, rtspPort: 554 } }],
          { name: 'B', ...nvr },
          554,
        )
        expect(out).toContain('not added twice')
      })

      it('streamUrl is an address, not a discriminator', async () => {
        const out = await runWith(
          [{ id: 7, name: 'A', config: { ...nvr, streamUrl: 'rtsp://a/1' } }],
          { name: 'B', ...nvr, streamUrl: 'rtsp://a/2' },
        )
        expect(out).toContain('not added twice')
      })
    })

    it('a discriminator the input leaves unset is not refused', async () => {
      const out = await run([{ id: 7, name: 'Ch 1', config: { ...nvr, channel: 1 } }], {
        name: 'Ch ?',
        ...nvr,
      })
      expect(out).not.toContain('not added twice')
    })
  })

  it('a hub older than the owner question: nothing is added, and the reason is to update the hub', async () => {
    const hub = gatedHub(
      answers({
        'deviceManager.previewDeviceOwner': new Error(
          'No procedure found on path "deviceManager.previewDeviceOwner"',
        ),
      }),
    )
    const out = JSON.stringify(await addCamera(hub.ctx, args, undefined))
    expect(out).toContain('update the hub first')
    expect(out).not.toContain('No procedure found')
    expect(writes(hub.calls)).toHaveLength(0)
  })

  it("the hub's refusal to give the camera an integration fails the add with its reason", async () => {
    const hub = gatedHub(
      answers({
        'deviceManager.previewDeviceOwner': new Error('the integration is switched off'),
      }),
    )
    const out = await addCamera(hub.ctx, args, undefined)
    expect(dryRunOf(out).token).toBeUndefined()
    expect(JSON.stringify(out)).toContain('the integration is switched off')
    expect(writes(hub.calls)).toHaveLength(0)
  })
})
