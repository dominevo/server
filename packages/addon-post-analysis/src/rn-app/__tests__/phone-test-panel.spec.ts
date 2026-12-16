import { describe, expect, it, vi } from 'vitest'
import {
  DOORBELL_CALL_RING_MS,
  PERSONAL_DEVICE_TEST_CALL_DELAYS,
  PERSONAL_DEVICE_TEST_CALL_MAX_RING_SECONDS,
  PERSONAL_DEVICE_TEST_CALL_MIN_RING_SECONDS,
  PersonalDeviceSendSelfTestCallInputSchema,
} from '@dominevo/types'
import { translatorFor } from '../i18n/index.js'
import { runTestCall, runTestPush } from '../phone-send.js'
import { groupsReadKey } from '../nc-api.js'
import { supportsTestCall, supportsTestTargets } from '../nc-kit-gate.js'
import {
  DEFAULT_RING_SECONDS,
  EMPTY_CALL_DRAFT,
  EMPTY_TEST_DRAFT,
  TEST_CALL_DELAYS,
  TEST_CALL_END_AFTER_SECONDS,
  TEST_CALL_END_LABEL_KEYS,
  TEST_CALL_RING_SECONDS,
  delayOfValue,
  endKindOfValue,
  testCallInputOf,
  testPanelView,
  testCallReady,
  testPushInputOf,
  effectiveServerId,
  serverPickerVisible,
  testServerId,
} from '../phone-model.js'

const HUB_A = { serverId: 'hub-a', name: 'Home', active: true }
const HUB_B = { serverId: 'hub-b', name: 'Cabin', active: false }

describe('the test panel gate (host API 17)', () => {
  it('is on only where the kit carries useKitSendTestCall', () => {
    expect(supportsTestCall({ useKitSendTestCall: () => ({ send: async () => null }) })).toBe(true)
    expect(supportsTestCall({ useKitSendTestPush: () => null })).toBe(false)
    expect(supportsTestCall({ useKitSendTestCall: undefined })).toBe(false)
  })
})

describe('the group in the test push', () => {
  it('passes bucketId only when a group is picked', () => {
    expect(testPushInputOf(EMPTY_TEST_DRAFT)).toEqual({ media: [], cameraId: null })
    expect(testPushInputOf({ media: ['image'], cameraId: 4, bucketId: 'grp-1' })).toEqual({
      media: ['image'],
      cameraId: 4,
      bucketId: 'grp-1',
    })
  })
})

describe('the call simulation inputs', () => {
  it('sends only what was set: the plain call is a delay of zero', () => {
    expect(testCallInputOf(EMPTY_CALL_DRAFT)).toEqual({ delaySeconds: 0 })
  })
  it('carries camera, delay, ring time and the simulated end', () => {
    const input = testCallInputOf({
      cameraId: 7,
      delaySeconds: 10,
      ringSeconds: 60,
      endKind: 'answered-elsewhere',
      endAfterSeconds: 20,
    })
    expect(input).toEqual({
      cameraId: 7,
      delaySeconds: 10,
      ringSeconds: 60,
      end: { kind: 'answered-elsewhere', afterSeconds: 20 },
    })
  })
  it('refuses an end that comes after the ring, against the default ring too', () => {
    expect(testCallReady({ ...EMPTY_CALL_DRAFT, endKind: 'withdrawn', endAfterSeconds: 30 })).toBe(
      false,
    )
    expect(testCallReady({ ...EMPTY_CALL_DRAFT, endKind: 'withdrawn', endAfterSeconds: 20 })).toBe(
      true,
    )
    expect(
      testCallReady({
        ...EMPTY_CALL_DRAFT,
        ringSeconds: 10,
        endKind: 'withdrawn',
        endAfterSeconds: 10,
      }),
    ).toBe(false)
  })
  it('every choice the panel offers is accepted by the cap schema', () => {
    expect(DEFAULT_RING_SECONDS).toBe(DOORBELL_CALL_RING_MS / 1000)
    expect([...TEST_CALL_DELAYS]).toEqual([...PERSONAL_DEVICE_TEST_CALL_DELAYS])
    for (const ringSeconds of TEST_CALL_RING_SECONDS) {
      expect(ringSeconds).toBeGreaterThanOrEqual(PERSONAL_DEVICE_TEST_CALL_MIN_RING_SECONDS)
      expect(ringSeconds).toBeLessThanOrEqual(PERSONAL_DEVICE_TEST_CALL_MAX_RING_SECONDS)
    }
    for (const delaySeconds of TEST_CALL_DELAYS) {
      for (const endAfterSeconds of TEST_CALL_END_AFTER_SECONDS) {
        const draft = {
          ...EMPTY_CALL_DRAFT,
          delaySeconds,
          ringSeconds: 120,
          endKind: 'withdrawn' as const,
          endAfterSeconds,
        }
        const parsed = PersonalDeviceSendSelfTestCallInputSchema.safeParse({
          deviceId: 1,
          ...testCallInputOf(draft),
        })
        expect(parsed.success).toBe(true)
      }
    }
  })
  it('has every new string in both languages', () => {
    for (const lang of ['en', 'it']) {
      const t = translatorFor(lang)
      for (const key of [
        'app.phone.groupLabel',
        'app.phone.groupNone',
        'app.phone.call.title',
        'app.phone.call.hint',
        'app.phone.call.cameraAuto',
        'app.phone.call.delayLabel',
        'app.phone.call.delayNow',
        'app.phone.call.ringLabel',
        'app.phone.call.ringDefault',
        'app.phone.call.endLabel',
        'app.phone.call.endNone',
        'app.phone.call.endAfterLabel',
        'app.phone.call.endTooLate',
        'app.phone.call.seconds',
        'app.phone.call.send',
        'app.phone.call.sent',
        'app.phone.call.scheduled',
        'app.phone.call.updateApp',
        ...Object.values(TEST_CALL_END_LABEL_KEYS),
      ]) {
        expect(t(key)).not.toBe(key)
      }
    }
  })
})

describe('the sends hand the kit hooks the draft inputs', () => {
  const t = (key: string, vars?: Record<string, string | number>): string =>
    vars === undefined ? key : `${key}:${JSON.stringify(vars)}`

  it('the test push gets the group', async () => {
    const send = vi.fn(async () => ({ ok: true as const }))
    const outcome = await runTestPush(send, { media: [], cameraId: null, bucketId: 'grp-1' }, t)
    expect(send).toHaveBeenCalledWith({ media: [], cameraId: null, bucketId: 'grp-1' })
    expect(outcome).toEqual({ kind: 'sent', text: 'app.phone.sent' })
  })
  it('a refused push shows the host text; a throw is an answer', async () => {
    const refused = await runTestPush(
      async () => ({ ok: false as const, error: 'no group' }),
      EMPTY_TEST_DRAFT,
      t,
    )
    expect(refused).toEqual({ kind: 'failed', error: 'no group' })
    const thrown = await runTestPush(
      async () => {
        throw new Error('offline')
      },
      EMPTY_TEST_DRAFT,
      t,
    )
    expect(thrown).toEqual({ kind: 'failed', error: 'offline' })
  })
  it('the call gets camera, delay, ring and end', async () => {
    const send = vi.fn(async () => ({
      status: 'scheduled' as const,
      callId: 'c',
      cameraId: 7,
      ringSeconds: 60,
      startsAtMs: 1,
    }))
    const draft = {
      cameraId: 7,
      delaySeconds: 10 as const,
      ringSeconds: 60,
      endKind: 'withdrawn' as const,
      endAfterSeconds: 5,
    }
    const outcome = await runTestCall(send, draft, t)
    expect(send).toHaveBeenCalledWith({
      cameraId: 7,
      delaySeconds: 10,
      ringSeconds: 60,
      end: { kind: 'withdrawn', afterSeconds: 5 },
    })
    expect(outcome).toEqual({ kind: 'sent', text: 'app.phone.call.scheduled:{"seconds":10}' })
  })
  it('a refused or failed call shows the host text', async () => {
    const refused = await runTestCall(
      async () => ({
        status: 'refused' as const,
        reason: 'rate-limited' as const,
        error: 'slow down',
      }),
      EMPTY_CALL_DRAFT,
      t,
    )
    expect(refused).toEqual({ kind: 'failed', error: 'slow down' })
    const sent = await runTestCall(
      async () => ({ status: 'sent' as const, callId: 'c', cameraId: 1, ringSeconds: 30 }),
      EMPTY_CALL_DRAFT,
      t,
    )
    expect(sent).toEqual({ kind: 'sent', text: 'app.phone.call.sent' })
  })
})

describe('without the test-call export', () => {
  it('reads no groups and shows neither the picker nor the call block, only the hint', () => {
    expect(testPanelView(false)).toEqual({
      groupPicker: false,
      callBlock: false,
      updateHint: true,
      readGroups: false,
    })
    expect(groupsReadKey(false)).toBeNull()
  })
  it('with it, shows both and reads the groups', () => {
    expect(testPanelView(true)).toEqual({
      groupPicker: true,
      callBlock: true,
      updateHint: false,
      readGroups: true,
    })
    expect(groupsReadKey(true)).not.toBeNull()
  })
  it('picker values map to typed values by lookup, an unknown one to null', () => {
    expect(delayOfValue('10')).toBe(10)
    expect(delayOfValue('7')).toBeNull()
    expect(endKindOfValue('withdrawn')).toBe('withdrawn')
    expect(endKindOfValue('none')).toBeNull()
  })
})

describe('the server picker (host API 18)', () => {
  it('the gate is the useKitTestTargets export', () => {
    expect(supportsTestTargets({ useKitTestTargets: () => [] })).toBe(true)
    expect(supportsTestTargets({ useKitSendTestCall: () => null })).toBe(false)
    expect(supportsTestTargets({ useKitTestTargets: undefined })).toBe(false)
  })

  it('is hidden below host API 18 and with fewer than two targets', () => {
    expect(serverPickerVisible(false, [HUB_A, HUB_B])).toBe(false)
    expect(serverPickerVisible(true, [])).toBe(false)
    expect(serverPickerVisible(true, [HUB_A])).toBe(false)
    expect(serverPickerVisible(true, [HUB_A, HUB_B])).toBe(true)
  })

  it('defaults to the active target, keeps a pick that is still a target, drops a stale one', () => {
    expect(effectiveServerId([HUB_A, HUB_B], null)).toBe('hub-a')
    expect(effectiveServerId([HUB_A, HUB_B], 'hub-b')).toBe('hub-b')
    expect(effectiveServerId([HUB_A, HUB_B], 'gone')).toBe('hub-a')
    expect(effectiveServerId([], null)).toBeNull()
  })

  it('passes serverId to the test push and to the test call, and omits it when unset', () => {
    expect(testPushInputOf({ ...EMPTY_TEST_DRAFT, serverId: 'hub-b' })).toEqual({
      media: [],
      cameraId: null,
      serverId: 'hub-b',
    })
    expect(testPushInputOf({ ...EMPTY_TEST_DRAFT, serverId: null })).toEqual({
      media: [],
      cameraId: null,
    })
    expect(testCallInputOf({ ...EMPTY_CALL_DRAFT, serverId: 'hub-b' })).toEqual({
      delaySeconds: 0,
      serverId: 'hub-b',
    })
    expect(testCallInputOf(EMPTY_CALL_DRAFT)).toEqual({ delaySeconds: 0 })
  })

  it('sends no serverId unless the picker is visible', () => {
    for (const targets of [[], [HUB_A]]) {
      const serverId = testServerId(true, targets, null)
      expect(serverId).toBeNull()
      expect(testPushInputOf({ ...EMPTY_TEST_DRAFT, serverId })).not.toHaveProperty('serverId')
      expect(testCallInputOf({ ...EMPTY_CALL_DRAFT, serverId })).not.toHaveProperty('serverId')
    }
    expect(testServerId(false, [HUB_A, HUB_B], 'hub-b')).toBeNull()
    expect(testServerId(true, [HUB_A, HUB_B], null)).toBe('hub-a')
    expect(testServerId(true, [HUB_A, HUB_B], 'hub-b')).toBe('hub-b')
  })

  it('reaches the host send of both runners with the serverId', async () => {
    const t = translatorFor('en')
    const push = vi.fn(async () => ({ ok: true as const }))
    await runTestPush(push, { ...EMPTY_TEST_DRAFT, serverId: 'hub-b' }, t)
    expect(push).toHaveBeenCalledWith(expect.objectContaining({ serverId: 'hub-b' }))
    const call = vi.fn(async () => ({
      status: 'failed' as const,
      error: 'v2.testPush.unknownServer',
    }))
    const outcome = await runTestCall(call, { ...EMPTY_CALL_DRAFT, serverId: 'hub-b' }, t)
    expect(call).toHaveBeenCalledWith(expect.objectContaining({ serverId: 'hub-b' }))
    expect(outcome).toEqual({
      kind: 'failed',
      error: 'v2.testPush.unknownServer',
    })
  })
})
