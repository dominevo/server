/**
 * The default integration and the camera add behind a camera typed into the NVR form (planning#993),
 * driven through the REAL provider methods with a fake `ctx.api`.
 */
import { type AddonContext, type DeviceSummary, DeviceType } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { ReolinkProviderAddon } from '../addon.js'
import { type ReolinkHubConnection, readHubConnection } from '../hub-connection.js'
import { cameraCreateMeta, findOwnedStandaloneCamera } from '../reolink-camera-redirect.js'
import { classifyReolinkHost } from '../reolink-connection-test.js'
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

const REOLINK = 'provider-reolink'

class TestAddon extends ReolinkProviderAddon {
  constructor(
    private readonly fake: AddonContext,
    private readonly onboarded: readonly OnboardedReolinkDevice[],
  ) {
    super()
  }
  override get ctx(): AddonContext {
    return this.fake
  }
  override async createDevice(): Promise<DeviceSummary> {
    throw new Error('the camera must be added through the hub, which decides its integration')
  }
  protected override listOnboardedForDiscovery() {
    return this.onboarded
  }
  add(connection: ReolinkHubConnection) {
    return this.addStandaloneCameraFromHubForm({
      connection,
      host: { kind: 'camera', model: 'E1' },
    })
  }
}

interface HarnessOptions {
  /** The addon's default integration, when the hub already has one. */
  readonly defaultId?: string
  readonly onboarded?: readonly OnboardedReolinkDevice[]
  /** The integration the hub says an existing device is in. */
  readonly ownedBy?: string
  readonly refusal?: Error
}

function harness(opts: HarnessOptions) {
  const added: Record<string, unknown>[] = []
  const logs: { msg: string; tags?: Record<string, unknown> }[] = []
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
  const rows =
    opts.defaultId === undefined
      ? []
      : [{ id: opts.defaultId, addonId: REOLINK, name: 'Reolink', info: {} }]
  const fake = {
    id: REOLINK,
    logger,
    // No `integrationInstances`: making an integration is the hub's, never this addon's.
    api: {
      integrations: { list: { query: async () => rows } },
      deviceManager: {
        getDevice: {
          query: async ({ deviceId }: { deviceId: number }) => ({
            id: deviceId,
            ...(opts.ownedBy !== undefined ? { integrationId: opts.ownedBy } : {}),
          }),
        },
        createDevice: {
          mutate: async (input: Record<string, unknown>) => {
            if (opts.refusal !== undefined) throw opts.refusal
            added.push(input)
            return {
              id: 77,
              name: 'E1',
              integration: { id: 'int_0004', name: 'Reolink', created: true },
            }
          },
        },
      },
    },
  } as unknown as AddonContext // documented type boundary: a partial addon context, only the members these methods read
  return { addon: new TestAddon(fake, opts.onboarded ?? []), added, logs }
}

describe('addStandaloneCameraFromHubForm', () => {
  it('adds through the hub, names no integration and answers the one the hub chose', async () => {
    const h = harness({})
    const out = await h.addon.add(connectionOf())
    expect(h.added).toEqual([
      {
        addonId: REOLINK,
        type: DeviceType.Camera,
        config: expect.objectContaining({
          host: '192.0.2.40',
          port: 9000,
          username: 'admin',
          password: 'secret-pw',
        }),
      },
    ])
    expect(out).toMatchObject({ integrationId: 'int_0004', deviceId: 77, deviceName: 'E1' })
  })

  it('a camera already owned by UID is reported under its own integration, not added again', async () => {
    const h = harness({
      defaultId: 'int_0001',
      ownedBy: 'int_0003',
      onboarded: [{ deviceId: 5, name: 'Porch', uid: 'UID-1', host: '192.0.2.99' }],
    })
    const out = await h.addon.add(connectionOf({ uid: 'UID-1' }))
    expect(h.added).toEqual([])
    expect(out).toMatchObject({ deviceId: 5, integrationId: 'int_0003' })
    expect(h.logs.some((l) => l.tags?.['deviceId'] === 5)).toBe(true)
  })

  it('an owned camera with no integration answers the default one, or the typed reason', async () => {
    const onboarded = [{ deviceId: 5, name: 'Porch', uid: 'UID-1' }]
    const withDefault = harness({ defaultId: 'int_0001', onboarded })
    expect(await withDefault.addon.add(connectionOf({ uid: 'UID-1' }))).toMatchObject({
      integrationId: 'int_0001',
    })
    await expect(
      harness({ onboarded }).addon.add(connectionOf({ uid: 'UID-1' })),
    ).rejects.toMatchObject({ i18nCode: 'reolink.default-integration-unavailable' })
  })

  it('an NVR channel camera on the same host does NOT block the add', async () => {
    const h = harness({
      onboarded: [{ deviceId: 8, name: 'NVR ch 2', host: '192.0.2.40', uid: 'CH-UID', channel: 2 }],
    })
    await h.addon.add(connectionOf())
    expect(h.added).toHaveLength(1)
  })

  it("the hub's refusal is the answer", async () => {
    const h = harness({ refusal: new Error('the integration is switched off') })
    await expect(h.addon.add(connectionOf())).rejects.toThrow('switched off')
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
