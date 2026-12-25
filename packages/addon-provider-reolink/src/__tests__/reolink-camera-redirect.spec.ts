/**
 * A single camera typed into the NVR / Home Hub form (planning#993): the host is classified from
 * what the library reads, the test reports a camera without adding it, and a create adds it to the
 * default integration instead of making an empty hub.
 */
import type { IntegrationInstanceRedirect } from '@dominevo/types'
import { integrationInstancesCapability, makeInMemoryRecords } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { redirectCameraHost } from '../reolink-camera-redirect.js'
import {
  buildReolinkInstances,
  ReolinkEvidenceCache,
  reolinkInstancesProvider,
  reolinkRecordKinds,
} from '../reolink-instances.js'
import {
  classifyReolinkHost,
  type ReolinkHostInfo,
  type ReolinkHubProbeFactory,
  testReolinkHubConnection,
  REOLINK_HUB_TEST_DEADLINE_MS,
} from '../reolink-connection-test.js'

const VALUES = {
  host: '192.0.2.40',
  port: 9000,
  username: 'admin',
  password: 'pw',
} as const
const REDIRECT: IntegrationInstanceRedirect = {
  integrationId: 'int_0001',
  deviceId: 42,
  deviceName: 'Porch',
  model: 'E1 Zoom',
}

function probeOf(host: ReolinkHostInfo, login: () => Promise<void> = async () => undefined) {
  const factory: ReolinkHubProbeFactory = () => ({
    login,
    channelCount: async () => 0,
    hostInfo: async () => host,
    close: async () => undefined,
  })
  return factory
}

function depsOf(host: ReolinkHostInfo, login?: () => Promise<void>) {
  const addStandaloneCamera = vi.fn(async () => REDIRECT)
  const logger = { info: vi.fn(), warn: vi.fn() }
  return {
    addStandaloneCamera,
    logger,
    deps: { makeProbe: probeOf(host, login), addStandaloneCamera, logger },
  }
}

describe('classifyReolinkHost', () => {
  it('a model, not an NVR, one CGI channel: a camera', () => {
    expect(
      classifyReolinkHost({
        isNvr: false,
        cgiChannels: 1,
        model: 'E1 Zoom',
        name: 'Porch',
      }).kind,
    ).toBe('camera')
  })
  it('the library calling it an NVR, or several CGI channels: a hub', () => {
    expect(
      classifyReolinkHost({
        isNvr: true,
        cgiChannels: 0,
        model: 'Reolink Home Hub',
        name: undefined,
      }).kind,
    ).toBe('hub')
    expect(
      classifyReolinkHost({
        isNvr: false,
        cgiChannels: 4,
        model: 'X',
        name: undefined,
      }).kind,
    ).toBe('hub')
  })
  it('an unread model is unknown, never a camera', () => {
    expect(
      classifyReolinkHost({
        isNvr: false,
        cgiChannels: 0,
        model: undefined,
        name: undefined,
      }).kind,
    ).toBe('unknown')
  })
})

describe('the connection test of a camera address', () => {
  it('says it is a camera and adds nothing', async () => {
    const result = await testReolinkHubConnection(
      {
        ...VALUES,
        rtspPort: 8554,
        transport: 'tcp',
        debugGeneral: false,
        debugSocketLogs: [],
      },
      probeOf({ kind: 'camera', model: 'E1 Zoom' }),
    )
    expect(result.status).toBe('validated')
    expect(result.detail).toContain('This address is a camera (E1 Zoom)')
  })
})

describe('redirectCameraHost', () => {
  it('adds a camera to the default integration and answers where it went', async () => {
    const { deps, addStandaloneCamera, logger } = depsOf({
      kind: 'camera',
      model: 'E1 Zoom',
    })
    expect(await redirectCameraHost(VALUES, deps)).toEqual(REDIRECT)
    expect(addStandaloneCamera).toHaveBeenCalledTimes(1)
    expect(logger.info).toHaveBeenCalled()
  })

  it('leaves an NVR / Home Hub to the integration path', async () => {
    const { deps, addStandaloneCamera } = depsOf({
      kind: 'hub',
      model: 'Reolink Home Hub',
    })
    expect(await redirectCameraHost(VALUES, deps)).toBeNull()
    expect(addStandaloneCamera).not.toHaveBeenCalled()
  })

  it('keeps a host whose model was not read as a hub, and says so', async () => {
    const { deps, addStandaloneCamera, logger } = depsOf({ kind: 'unknown' })
    expect(await redirectCameraHost(VALUES, deps)).toBeNull()
    expect(addStandaloneCamera).not.toHaveBeenCalled()
    expect(logger.warn).toHaveBeenCalledTimes(1)
  })

  it('a failed login falls through, and says so', async () => {
    const { deps, addStandaloneCamera, logger } = depsOf({ kind: 'camera' }, async () => {
      throw new Error('login failed: empty reply')
    })
    expect(await redirectCameraHost(VALUES, deps)).toBeNull()
    expect(addStandaloneCamera).not.toHaveBeenCalled()
    expect(logger.warn).toHaveBeenCalledTimes(1)
  })

  it('a form without a host or a password is not probed', async () => {
    const { deps, addStandaloneCamera } = depsOf({ kind: 'camera' })
    expect(await redirectCameraHost({ name: 'x' }, deps)).toBeNull()
    expect(await redirectCameraHost({ host: '192.0.2.40' }, deps)).toBeNull()
    expect(addStandaloneCamera).not.toHaveBeenCalled()
  })
})

describe('the integration provider handed to the hub', () => {
  it('the hub waits for the whole redirect: the login, then the add through the hub', () => {
    const addThroughHubMs = 60_000 // the transport default, which `createDevice` keeps
    expect(integrationInstancesCapability.methods.redirectInstance.timeoutMs).toBeGreaterThan(
      REOLINK_HUB_TEST_DEADLINE_MS + addThroughHubMs,
    )
  })

  async function providerWith(
    redirect: Parameters<typeof reolinkInstancesProvider>[1]['cameraRedirect'],
  ) {
    const world = makeInMemoryRecords('provider-reolink')
    await world.records.declare(reolinkRecordKinds)
    const deps = {
      onChanged: async () => undefined,
      registryEvidenceOf: async () => null,
      makeHubProbe: probeOf({ kind: 'camera', model: 'E1 Zoom' }),
    }
    return reolinkInstancesProvider(buildReolinkInstances(world.records, deps), {
      registryEvidenceOf: deps.registryEvidenceOf,
      evidenceCache: new ReolinkEvidenceCache(),
      ...(redirect !== undefined ? { cameraRedirect: redirect } : {}),
    })
  }

  it('answers the redirect for a camera address', async () => {
    const { deps } = depsOf({ kind: 'camera', model: 'E1 Zoom' })
    const provider = await providerWith(deps)
    expect(await provider.redirectInstance?.({ values: VALUES, kind: 'connection' })).toEqual(
      REDIRECT,
    )
  })

  it('only the NVR / Home Hub form is asked: another kind, or none, is never redirected', async () => {
    const { deps, addStandaloneCamera } = depsOf({ kind: 'camera', model: 'E1 Zoom' })
    const provider = await providerWith(deps)
    expect(await provider.redirectInstance?.({ values: VALUES, kind: 'default' })).toBeNull()
    expect(await provider.redirectInstance?.({ values: VALUES })).toBeNull()
    expect(addStandaloneCamera).not.toHaveBeenCalled()
  })

  it('declares no redirect when the addon wires none', async () => {
    expect((await providerWith(undefined)).redirectInstance).toBeUndefined()
  })
})
