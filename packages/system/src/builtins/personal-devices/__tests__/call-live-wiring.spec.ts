/**
 * The wiring of the call pass route and of the end of the grants left from before (D1336).
 */
import { createServer } from 'node:http'
import {
  CALLER_DEVICE_BINDING_HEADER,
  CALLER_IS_ADMIN_HEADER,
  CALLER_USER_ID_HEADER,
  type AddonDataPlane,
  type DataPlaneHandler,
  DeviceType,
} from '@dominevo/types'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { createLeftGrantsSweep, serveCallPasses } from '../call/call-live-wiring.js'
import { spyLogger } from './push-test-support.js'

const PHONE = 31
const CAMERA = 615

async function served(viewers: readonly string[]) {
  const serve = vi.fn<AddonDataPlane['serve']>(async ({ prefix }) => ({
    baseUrl: 'http://127.0.0.1',
    prefix,
    dispose: async () => {},
  }))
  const usersWhoSeeDevice = vi.fn(async () => viewers)
  const calls = {
    standingOf: () => ({ kind: 'ringing', cameraId: CAMERA, doorbellDeviceId: 700 }) as const,
    answerForPass: async () => ({ known: true }),
    grantFor: () => 'grant-1',
    passGiven: async () => true,
    releaseGrant: async () => {},
    hangUp: async () => {},
  }
  await serveCallPasses({
    plane: { serve },
    logger: spyLogger(),
    calls,
    getDevice: async (deviceId) =>
      deviceId === PHONE
        ? { type: DeviceType.Generic, parentDeviceId: null, ownerUserId: 'alice' }
        : { type: DeviceType.Camera, parentDeviceId: null },
    usersWhoSeeDevice,
    publicBase: async () => 'https://hub.example.com',
    mint: async () => ({ status: 'ok', token: 't', expiresAt: 1, talk: true }),
  })
  const registration = serve.mock.calls[0]?.[0]
  if (registration === undefined) throw new Error('nothing served')
  return { registration, usersWhoSeeDevice }
}

async function ask(handler: DataPlaneHandler): Promise<number> {
  const server = createServer((req, res) => void handler(req, res))
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready))
  onTestFinished(() => {
    server.close()
  })
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('no port')
  const answered = await fetch(`http://127.0.0.1:${address.port}/call-1`, {
    headers: {
      [CALLER_USER_ID_HEADER]: 'alice',
      [CALLER_IS_ADMIN_HEADER]: '0',
      [CALLER_DEVICE_BINDING_HEADER]: String(PHONE),
      connection: 'close',
    },
  })
  return answered.status
}

describe('the call pass route', () => {
  it('is served to people, device credentials included', async () => {
    const { registration } = await served(['alice'])
    expect(registration).toMatchObject({
      prefix: 'call-live',
      access: 'viewer',
      deviceExtension: true,
    })
  })

  it('asks who sees the camera of the call', async () => {
    const allowed = await served(['alice'])
    expect(await ask(allowed.registration.handler)).toBe(200)
    expect(allowed.usersWhoSeeDevice).toHaveBeenCalledWith(CAMERA, ['alice'])
    const refused = await served([])
    expect(await ask(refused.registration.handler)).toBe(403)
  })
})

describe('the grants left from before this start', () => {
  it('are ended once', async () => {
    const endAll = vi.fn(async () => {})
    const sweep = createLeftGrantsSweep({ endAll, logger: spyLogger() })
    sweep()
    sweep()
    await new Promise((resolve) => setImmediate(resolve))
    sweep()
    expect(endAll).toHaveBeenCalledTimes(1)
  })

  it('are asked for again after a failure, which is logged', async () => {
    const endAll = vi.fn<() => Promise<void>>().mockRejectedValueOnce(new Error('no hub'))
    endAll.mockResolvedValue(undefined)
    const logger = spyLogger()
    const sweep = createLeftGrantsSweep({ endAll, logger })
    sweep()
    await new Promise((resolve) => setImmediate(resolve))
    expect(logger.warn).toHaveBeenCalled()
    sweep()
    expect(endAll).toHaveBeenCalledTimes(2)
  })
})
