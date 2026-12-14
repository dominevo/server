import type { CapCaller } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { SelfTestCallService, type SelfTestCallPorts } from '../call/self-test-call.js'
import type { TestCallStart, TestCallStartResult } from '../call/doorbell-call-service.js'
import type { SelfTestGate } from '../push/personal-push-service.js'
import { spyLogger } from './push-test-support.js'

const PHONE = 31
const DOORBELL_CAMERA = 615
const OTHER_CAMERA = 616
const alice: CapCaller = { userId: 'alice', isAdmin: false }

interface Options {
  readonly gate?: SelfTestGate
  readonly doorbells?: readonly number[]
  readonly cameras?: readonly number[]
  readonly visible?: readonly number[]
}

function setup(options: Options = {}) {
  const startTestCall = vi.fn(
    async (start: TestCallStart): Promise<TestCallStartResult> =>
      start.delayMs > 0
        ? { status: 'scheduled', callId: 'c1', startsAtMs: 99 }
        : { status: 'sent', callId: 'c1' },
  )
  const logger = spyLogger()
  const ports: SelfTestCallPorts = {
    logger,
    admit: async () => options.gate ?? { kind: 'admitted' },
    doorbellCameras: () => options.doorbells ?? [DOORBELL_CAMERA],
    allCameras: async () => options.cameras ?? [OTHER_CAMERA, DOORBELL_CAMERA],
    canView: async (_caller, cameraId) =>
      (options.visible ?? [DOORBELL_CAMERA, OTHER_CAMERA]).includes(cameraId),
    calls: { startTestCall },
  }
  return { service: new SelfTestCallService(ports), startTestCall, logger }
}

describe('the owner test call', () => {
  it('rings the own phone: the first doorbell camera by default, the doorbell ring time', async () => {
    const world = setup()
    const out = await world.service.send({ deviceId: PHONE, caller: alice })
    expect(out).toEqual({
      status: 'sent',
      callId: 'c1',
      cameraId: DOORBELL_CAMERA,
      ringSeconds: 30,
    })
    expect(world.startTestCall).toHaveBeenCalledWith({
      phoneDeviceId: PHONE,
      cameraId: DOORBELL_CAMERA,
      logDeviceId: DOORBELL_CAMERA,
      ringMs: 30_000,
      delayMs: 0,
    })
  })

  it('refuses a phone that is not the caller own, and rings nothing', async () => {
    const world = setup({ gate: { kind: 'not-own-device' } })
    expect(await world.service.send({ deviceId: PHONE, caller: alice })).toEqual({
      status: 'refused',
      reason: 'not-own-device',
    })
    expect(world.startTestCall).not.toHaveBeenCalled()
  })

  it('refuses over the rate limit, with the wait', async () => {
    const world = setup({ gate: { kind: 'rate-limited', retryAfter: 7 } })
    expect(await world.service.send({ deviceId: PHONE, caller: alice })).toEqual({
      status: 'refused',
      reason: 'rate-limited',
      retryAfter: 7,
    })
    expect(world.startTestCall).not.toHaveBeenCalled()
  })

  it('refuses a camera the caller may not see, and logs it with the phone tag', async () => {
    const world = setup({ visible: [DOORBELL_CAMERA] })
    const out = await world.service.send({
      deviceId: PHONE,
      caller: alice,
      cameraId: OTHER_CAMERA,
    })
    expect(out).toEqual({ status: 'refused', reason: 'camera-not-visible' })
    expect(world.startTestCall).not.toHaveBeenCalled()
    expect(world.logger.warn).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ tags: { deviceId: PHONE } }),
    )
  })

  it('without a camera: a doorbell the caller cannot see is skipped, then the first camera', async () => {
    const world = setup({
      doorbells: [DOORBELL_CAMERA],
      visible: [OTHER_CAMERA],
    })
    const out = await world.service.send({ deviceId: PHONE, caller: alice })
    expect(out).toMatchObject({ status: 'sent', cameraId: OTHER_CAMERA })
  })

  it('refuses when the caller sees no camera at all', async () => {
    const world = setup({ visible: [] })
    expect(await world.service.send({ deviceId: PHONE, caller: alice })).toEqual({
      status: 'refused',
      reason: 'no-camera',
    })
  })

  it('passes the delay, the ring time and the simulated end in milliseconds', async () => {
    const world = setup()
    const out = await world.service.send({
      deviceId: PHONE,
      caller: alice,
      cameraId: OTHER_CAMERA,
      delaySeconds: 10,
      ringSeconds: 20,
      end: { kind: 'answered-elsewhere', afterSeconds: 5 },
    })
    expect(out).toEqual({
      status: 'scheduled',
      callId: 'c1',
      cameraId: OTHER_CAMERA,
      ringSeconds: 20,
      startsAtMs: 99,
      end: { kind: 'answered-elsewhere', afterSeconds: 5 },
    })
    expect(world.startTestCall).toHaveBeenCalledWith(
      expect.objectContaining({
        delayMs: 10_000,
        ringMs: 20_000,
        end: { kind: 'answered-elsewhere', afterMs: 5_000 },
      }),
    )
  })

  it('answers the service refusal as its reason', async () => {
    const world = setup()
    world.startTestCall.mockResolvedValueOnce({
      status: 'refused',
      reason: 'no-call-token',
    })
    expect(await world.service.send({ deviceId: PHONE, caller: alice })).toEqual({
      status: 'refused',
      reason: 'no-call-token',
    })
  })
})
