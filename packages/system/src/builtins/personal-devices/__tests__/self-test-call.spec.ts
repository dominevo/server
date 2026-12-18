import { type CapCaller, PersonalDeviceSendSelfTestCallInputSchema } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import type { CallDropReason } from '../call/call-push-sender.js'
import { SelfTestCallService, type SelfTestCallPorts } from '../call/self-test-call.js'
import type { TestCallStart, TestCallStartResult } from '../call/doorbell-call-service.js'
import type { SelfTestGate, SelfTestOwnerCheck } from '../push/personal-push-service.js'
import { spyLogger } from './push-test-support.js'

const PHONE = 31
const DOORBELL_CAMERA = 615
const OTHER_CAMERA = 616
const alice: CapCaller = { userId: 'alice', isAdmin: false }

interface Options {
  readonly gate?: SelfTestGate
  readonly owner?: SelfTestOwnerCheck
  readonly ringRefusal?: CallDropReason | null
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
  const admit = vi.fn((): SelfTestGate => options.gate ?? { kind: 'admitted' })
  const ports: SelfTestCallPorts = {
    logger,
    checkOwner: async () => options.owner ?? 'owner',
    admit: admit,
    ringRefusal: async () => options.ringRefusal ?? null,
    doorbellCameras: () => options.doorbells ?? [DOORBELL_CAMERA],
    allCameras: async () => options.cameras ?? [OTHER_CAMERA, DOORBELL_CAMERA],
    canView: async (_caller, cameraId) =>
      (options.visible ?? [DOORBELL_CAMERA, OTHER_CAMERA]).includes(cameraId),
    calls: { startTestCall },
  }
  return { service: new SelfTestCallService(ports), startTestCall, logger, admit }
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
    const world = setup({ owner: 'not-own-device' })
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

  it('an installation mismatch is a typed refusal, not a throw, and spends no slot', async () => {
    const world = setup({ owner: 'installation-mismatch' })
    expect(await world.service.send({ deviceId: PHONE, caller: alice })).toEqual({
      status: 'refused',
      reason: 'installation-mismatch',
    })
    expect(world.admit).not.toHaveBeenCalled()
  })

  it.each([
    ['camera-not-visible', { visible: [DOORBELL_CAMERA] }, { cameraId: OTHER_CAMERA }],
    ['no-camera', { visible: [] }, {}],
    ['no-call-token', { ringRefusal: 'no-call-token' as const }, {}],
  ] as const)('a %s refusal spends no rate-limit slot', async (reason, options, extra) => {
    const world = setup(options)
    const out = await world.service.send({ deviceId: PHONE, caller: alice, ...extra })
    expect(out).toMatchObject({ status: 'refused', reason })
    expect(world.admit).not.toHaveBeenCalled()
  })

  it('a phone that cannot be rung for another reason is not-ringable, with the reason', async () => {
    const world = setup({ ringRefusal: 'no-transport' })
    expect(await world.service.send({ deviceId: PHONE, caller: alice })).toEqual({
      status: 'refused',
      reason: 'not-ringable',
      detail: 'no-transport',
    })
    expect(world.admit).not.toHaveBeenCalled()
  })
})

describe('the input schema', () => {
  const input = (end: { afterSeconds: number }, ringSeconds?: number) =>
    PersonalDeviceSendSelfTestCallInputSchema.safeParse({
      deviceId: 1,
      end: { kind: 'withdrawn', ...end },
      ...(ringSeconds === undefined ? {} : { ringSeconds }),
    }).success

  it('the end must come before the ring ends, with the DEFAULT ring time too', () => {
    expect(input({ afterSeconds: 29 })).toBe(true)
    expect(input({ afterSeconds: 30 })).toBe(false)
    expect(input({ afterSeconds: 45 }, 60)).toBe(true)
    expect(input({ afterSeconds: 60 }, 60)).toBe(false)
  })
})
