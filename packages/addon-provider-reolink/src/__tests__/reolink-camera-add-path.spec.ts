/**
 * The default integration and the camera add behind a camera typed into the NVR form (planning#993),
 * driven through the REAL provider methods with a fake `ctx.api`.
 */
import { type AddonContext, type DeviceSummary, DeviceType } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { ReolinkProviderAddon } from '../addon.js'
import { cameraCreateMeta, findOwnedStandaloneCamera } from '../reolink-camera-redirect.js'
import { classifyReolinkHost } from '../reolink-connection-test.js'
import { readHubConnection, type ReolinkHubConnection } from '../hub-connection.js'
import type { OnboardedReolinkDevice } from '../reolink-discovery-map.js'

function connectionOf(extra: Record<string, unknown> = {}): ReolinkHubConnection {
  const read = readHubConnection({
    host: '192.0.2.40',
    port: 9000,
    username: 'admin',
    password: 'secret-pw',
    ...extra,
  })
  if (read.kind !== 'ok') throw new Error('fixture connection must be valid')
  return read.connection
}

interface Harness {
  readonly addon: TestAddon
  readonly created: { name: string; integrationId?: string }[]
  readonly createdDevices: Record<string, unknown>[]
  readonly logs: { msg: string; tags?: Record<string, unknown> }[]
}

class TestAddon extends ReolinkProviderAddon {
  constructor(
    private readonly fake: AddonContext,
    private readonly onboarded: readonly OnboardedReolinkDevice[],
    private readonly deviceCreate: (input: Record<string, unknown>) => Promise<DeviceSummary>,
  ) {
    super()
  }
  override get ctx(): AddonContext {
    return this.fake
  }
  // biome-ignore lint/suspicious/useAwait: matches the base signature
  override async createDevice(input: Parameters<ReolinkProviderAddon['createDevice']>[0]) {
    return this.deviceCreate({ ...input })
  }
  protected override listOnboardedForDiscovery() {
    return this.onboarded
  }
  ensure() {
    return this.ensureDefaultIntegrationId()
  }
  add(connection: ReolinkHubConnection) {
    return this.addStandaloneCameraFromHubForm({
      connection,
      host: { kind: 'camera', model: 'E1' },
    })
  }
}

function harness(opts: {
  readonly integrations?: readonly { id: string; addonId: string; name: string; info: object }[]
  readonly onboarded?: readonly OnboardedReolinkDevice[]
  readonly createFails?: boolean
}): Harness {
  const created: { name: string; integrationId?: string }[] = []
  const createdDevices: Record<string, unknown>[] = []
  const logs: { msg: string; tags?: Record<string, unknown> }[] = []
  const rows = [...(opts.integrations ?? [])]
  const log = (msg: string, o?: { tags?: Record<string, unknown> }): void => {
    logs.push({ msg, ...(o?.tags !== undefined ? { tags: o.tags } : {}) })
  }
  const logger = {
    info: log,
    warn: log,
    error: log,
    debug: log,
    child: () => logger,
    withTags: () => logger,
  }
  const fake = {
    id: 'provider-reolink',
    logger,
    api: {
      integrations: { list: { query: async () => rows } },
      integrationInstances: {
        createInstance: {
          mutate: vi.fn(async (input: { name: string; addonId?: string }) => {
            // The transport refuses an unpinned create (planning#993): this fake used to accept
            // one, which is how the missing pin shipped.
            if (input.addonId !== 'provider-reolink') {
              throw new Error('integrationInstances.createInstance: addonId required')
            }
            await new Promise((r) => setTimeout(r, 5))
            if (opts.createFails) throw new Error('refused')
            const id = `int_${String(rows.length + 1).padStart(4, '0')}`
            rows.push({ id, addonId: 'provider-reolink', name: input.name, info: {} })
            created.push({ name: input.name })
            return { id }
          }),
        },
      },
    },
  } as unknown as AddonContext // documented type boundary: a partial addon context, only the members these methods read
  const addon = new TestAddon(fake, opts.onboarded ?? [], async (input) => {
    createdDevices.push(input)
    return {
      id: 77,
      name: String(input['config'] && (input['config'] as { name: string }).name),
    } as DeviceSummary
  })
  return { addon, created, createdDevices, logs }
}

describe('ensureDefaultIntegrationId', () => {
  it('two concurrent saves on a fresh install make ONE default integration', async () => {
    const h = harness({})
    const [a, b] = await Promise.all([h.addon.ensure(), h.addon.ensure()])
    expect(h.created).toHaveLength(1)
    expect(a).toBe(b)
  })

  it('an existing default is reused, nothing is created', async () => {
    const h = harness({
      integrations: [{ id: 'int_0009', addonId: 'provider-reolink', name: 'Reolink', info: {} }],
    })
    expect(await h.addon.ensure()).toBe('int_0009')
    expect(h.created).toHaveLength(0)
  })

  it('a refused create is the typed reason', async () => {
    const h = harness({ createFails: true })
    await expect(h.addon.ensure()).rejects.toMatchObject({
      i18nCode: 'reolink.default-integration-unavailable',
    })
  })
})

describe('addStandaloneCameraFromHubForm', () => {
  it('creates through the provider createDevice with the password and the default integration', async () => {
    const h = harness({})
    const out = await h.addon.add(connectionOf())
    expect(h.createdDevices).toHaveLength(1)
    expect(h.createdDevices[0]).toMatchObject({
      type: DeviceType.Camera,
      integrationId: out.integrationId,
      config: { host: '192.0.2.40', port: 9000, username: 'admin', password: 'secret-pw' },
    })
    expect(out.deviceId).toBe(77)
  })

  it('a camera already owned by UID is reported, not added again, with a deviceId-tagged log', async () => {
    const h = harness({
      integrations: [{ id: 'int_0001', addonId: 'provider-reolink', name: 'Reolink', info: {} }],
      onboarded: [{ deviceId: 5, name: 'Porch', uid: 'UID-1', host: '192.0.2.99' }],
    })
    const out = await h.addon.add(connectionOf({ uid: 'UID-1' }))
    expect(h.createdDevices).toHaveLength(0)
    expect(out).toMatchObject({ deviceId: 5, integrationId: 'int_0001' })
    expect(h.logs.some((l) => l.tags?.['deviceId'] === 5)).toBe(true)
  })

  it('an NVR channel camera on the same host does NOT block the add', async () => {
    const h = harness({
      integrations: [{ id: 'int_0001', addonId: 'provider-reolink', name: 'Reolink', info: {} }],
      onboarded: [{ deviceId: 8, name: 'NVR ch 2', host: '192.0.2.40', uid: 'CH-UID', channel: 2 }],
    })
    await h.addon.add(connectionOf())
    expect(h.createdDevices).toHaveLength(1)
  })

  it('a refused default integration surfaces the typed reason and adds nothing', async () => {
    const h = harness({ createFails: true })
    await expect(h.addon.add(connectionOf())).rejects.toMatchObject({
      i18nCode: 'reolink.default-integration-unavailable',
    })
    expect(h.createdDevices).toHaveLength(0)
  })
})

describe('findOwnedStandaloneCamera', () => {
  it('matches a standalone camera without a UID by host, never a channel camera', () => {
    const standalone: OnboardedReolinkDevice = { deviceId: 1, name: 'A', host: '192.0.2.40' }
    const channel: OnboardedReolinkDevice = {
      deviceId: 2,
      name: 'B',
      host: '192.0.2.40',
      channel: 0,
    }
    expect(findOwnedStandaloneCamera([channel], { host: '192.0.2.40' })).toBeUndefined()
    expect(findOwnedStandaloneCamera([channel, standalone], { host: '192.0.2.40' })?.deviceId).toBe(
      1,
    )
  })
})

describe('the integration reaches the created camera', () => {
  it('cameraCreateMeta carries the origin integration, and none when unnamed', () => {
    expect(cameraCreateMeta('Porch', { integrationId: 'int_0001' })).toEqual({
      type: DeviceType.Camera,
      name: 'Porch',
      integrationId: 'int_0001',
    })
    expect(cameraCreateMeta('Porch', undefined)).toEqual({ type: DeviceType.Camera, name: 'Porch' })
  })
})

describe('classifyReolinkHost with a channel count that did not answer', () => {
  it('stays unknown (the hub path), never a camera', () => {
    expect(
      classifyReolinkHost({ isNvr: false, cgiChannels: null, model: 'E1', name: undefined }).kind,
    ).toBe('unknown')
  })
})
