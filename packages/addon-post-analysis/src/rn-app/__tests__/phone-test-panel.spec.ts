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
import { supportsTestCall } from '../nc-kit-gate.js'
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
  groupPickerState,
  testCallReady,
  testPushInputOf,
} from '../phone-model.js'

describe('the test panel gate (host API 17)', () => {
  it('is on only where the kit carries useKitSendTestCall', () => {
    expect(supportsTestCall({ useKitSendTestCall: () => ({ send: async () => null }) })).toBe(true)
    expect(supportsTestCall({ useKitSendTestPush: () => null })).toBe(false)
    expect(supportsTestCall({ useKitSendTestCall: undefined })).toBe(false)
  })
})

describe('the group in the test push', () => {
  it('passes groupId only when a group is picked', () => {
    expect(testPushInputOf(EMPTY_TEST_DRAFT)).toEqual({ media: [], cameraId: null })
    expect(testPushInputOf({ media: ['image'], cameraId: 4, groupId: 'grp-1' })).toEqual({
      media: ['image'],
      cameraId: 4,
      groupId: 'grp-1',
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
    const outcome = await runTestPush(send, { media: [], cameraId: null, groupId: 'grp-1' }, t)
    expect(send).toHaveBeenCalledWith({ media: [], cameraId: null, groupId: 'grp-1' })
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
    expect(testPanelView(false, true)).toEqual({
      groupPicker: false,
      callBlock: false,
      updateHint: true,
      readGroups: false,
    })
    expect(groupsReadKey(false)).toBeNull()
  })
  it('with it, shows both and reads the groups', () => {
    expect(testPanelView(true, true)).toEqual({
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

describe('the group choice has three read states and a non-admin case (D315)', () => {
  const admin = testPanelView(true, true)
  it('a non-admin reads no groups and is shown no group choice, yet the test push stays', () => {
    const user = testPanelView(true, false)
    expect(user.readGroups).toBe(false)
    expect(user.groupPicker).toBe(false)
    expect(user.callBlock).toBe(true)
    expect(groupPickerState(user, { data: undefined, error: 'FORBIDDEN' })).toBe('hidden')
    expect(testPushInputOf(EMPTY_TEST_DRAFT).groupId).toBeUndefined()
  })
  it('pending, failed and answered-empty are distinct for an admin', () => {
    expect(groupPickerState(admin, { data: undefined, error: null })).toBe('pending')
    expect(groupPickerState(admin, { data: undefined, error: 'boom' })).toBe('failed')
    expect(groupPickerState(admin, { data: [], error: null })).toBe('empty')
    expect(groupPickerState(admin, { data: [{ id: 'g' }], error: null })).toBe('ready')
  })
})

describe('a test always goes to the selected server', () => {
  it('the push input and the call input carry no serverId', () => {
    expect(testPushInputOf(EMPTY_TEST_DRAFT)).not.toHaveProperty('serverId')
    expect(testCallInputOf(EMPTY_CALL_DRAFT)).not.toHaveProperty('serverId')
  })

  it('the runners hand the host send no serverId', async () => {
    const t = translatorFor('en')
    const push = vi.fn(async (_input: object) => ({ ok: true as const }))
    await runTestPush(push, EMPTY_TEST_DRAFT, t)
    expect(push.mock.calls[0]?.[0]).not.toHaveProperty('serverId')
    const call = vi.fn(async (_input: object) => ({ status: 'failed' as const, error: 'x' }))
    await runTestCall(call, EMPTY_CALL_DRAFT, t)
    expect(call.mock.calls[0]?.[0]).not.toHaveProperty('serverId')
  })
})
