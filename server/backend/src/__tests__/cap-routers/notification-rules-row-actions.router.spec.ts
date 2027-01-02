/**
 * The two actions of a list row through the LIVE generated router (D1352): a signed-in person
 * silences a row's device for themselves, and who they are comes from the session, never from the
 * input; taking a device out of a rule, and everything around it, is an administrator's.
 */
import type { DeviceScopeLookup } from '@dominevo/server/system'
import type { CapCaller } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import type { TrpcContext } from '../../api/trpc/trpc.context.js'
import { buildMountedCapRouterForTest, invokeProcedure, makeCtx } from './harness.js'

const lookup: DeviceScopeLookup = {
  getAncestors: () => [],
  getType: () => 'camera',
  getLocation: () => null,
}

/** An ordinary signed-in person who was given camera 7, and no feature. */
function person(): TrpcContext {
  const scopes = [{ type: 'grants' as const, items: [{ kind: 'device' as const, deviceId: 7 }] }]
  return {
    ...makeCtx('user', { id: 'alice', interactive: true, scopes }),
    deviceScopeLookup: lookup,
  }
}

interface Seen {
  caller?: CapCaller
  calls: string[]
}

const ADMIN_METHODS = [
  ['previewRowDeviceRemoval', { n: 'ref', deviceId: 7 }],
  ['removeRowDeviceFromRule', { n: 'ref', deviceId: 7 }],
  [
    'undoRuleDeviceChange',
    { ruleId: 'r1', deviceId: 7, change: 'added-to-excluded', ruleUpdatedAt: 1 },
  ],
  ['restoreRuleDevice', { ruleId: 'r1', deviceId: 7 }],
  ['listRuleDeviceScopes', {}],
] as const

function makeRouter(seen: Seen): ReturnType<typeof buildMountedCapRouterForTest> {
  const refusal = { ok: false, reason: 'rule-gone' }
  return buildMountedCapRouterForTest('notification-rules', () => ({
    silenceRowDevice: async (input: { caller: CapCaller }) => {
      seen.caller = input.caller
      seen.calls.push('silenceRowDevice')
      return { ok: false, reason: 'not-listed' }
    },
    previewRowDeviceRemoval: async () => (seen.calls.push('previewRowDeviceRemoval'), refusal),
    removeRowDeviceFromRule: async () => (seen.calls.push('removeRowDeviceFromRule'), refusal),
    undoRuleDeviceChange: async () => (seen.calls.push('undoRuleDeviceChange'), refusal),
    restoreRuleDevice: async () => (seen.calls.push('restoreRuleDevice'), refusal),
    listRuleDeviceScopes: async () => (seen.calls.push('listRuleDeviceScopes'), { rules: [] }),
  }))
}

describe('notification-rules: the actions of a list row', () => {
  it('a person silences a row for themselves; a caller in the input is not believed', async () => {
    const seen: Seen = { calls: [] }
    const res = await invokeProcedure(makeRouter(seen), 'silenceRowDevice', person(), {
      n: 'ref',
      deviceId: 7,
      minutes: 10080,
      caller: { userId: 'somebody-else', isAdmin: true },
    })
    expect(res).toMatchObject({ ok: true, value: { ok: false, reason: 'not-listed' } })
    expect(seen.caller).toMatchObject({ userId: 'alice', isAdmin: false })
    // What the person may see is stamped by the hub: the provider judges the row's device on it.
    expect(seen.caller?.viewableDevices).toBeDefined()
  })

  it('a silence is one day or seven, nothing else', async () => {
    const seen: Seen = { calls: [] }
    const res = await invokeProcedure(makeRouter(seen), 'silenceRowDevice', person(), {
      n: 'ref',
      deviceId: 7,
      minutes: 60,
    })
    expect(res).toMatchObject({ ok: false })
    expect(seen.calls).toEqual([])
  })

  it('a rule is changed, and read, by an administrator only', async () => {
    const seen: Seen = { calls: [] }
    for (const [method, input] of ADMIN_METHODS) {
      const res = await invokeProcedure(makeRouter(seen), method, person(), input)
      expect(res, method).toMatchObject({ ok: false, code: 'FORBIDDEN' })
    }
    expect(seen.calls).toEqual([])
    for (const [method, input] of ADMIN_METHODS) {
      const res = await invokeProcedure(makeRouter(seen), method, makeCtx('admin'), input)
      expect(res, method).toMatchObject({ ok: true })
    }
    expect(seen.calls).toEqual(ADMIN_METHODS.map(([method]) => method))
  })
})
