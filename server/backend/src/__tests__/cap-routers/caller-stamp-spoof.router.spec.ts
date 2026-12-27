/**
 * A session cannot supply the caller stamp (D881).
 *
 * `keychain`, `device-history` and `records` trust `callerAddonId` in their
 * input to decide WHOSE data a call touches. The generated mount parses with
 * `.loose()`, so an admin session could add the key itself and act as another
 * addon. The mount strips it for these caps: the provider sees no caller.
 */
import { describe, expect, it, vi } from 'vitest'
import { makeCtx, invokeProcedure, buildCapRouterForTest } from './harness.js'

const SPOOF = 'victim-addon'

async function seenByProvider(capName: string, method: string, input: Record<string, unknown>) {
  const spy = vi.fn(async (_input: unknown) => null)
  const provider = new Proxy({}, { get: () => spy })
  const router = buildCapRouterForTest(capName, () => provider)
  await invokeProcedure(router, method, makeCtx('admin'), { ...input, callerAddonId: SPOOF })
  return spy.mock.calls[0]?.[0]
}

describe('caller stamp cannot be supplied over the mount', () => {
  it('records: a spoofed callerAddonId never reaches the provider', async () => {
    const seen = await seenByProvider('records', 'get', { kind: 'target', id: 'a' })
    expect(seen).toEqual({ kind: 'target', id: 'a' })
  })

  it('keychain: a spoofed callerAddonId never reaches the provider', async () => {
    const seen = await seenByProvider('keychain', 'resolve', {
      refs: ['secret://victim-addon/global/x'],
    })
    expect(JSON.stringify(seen)).not.toContain(SPOOF + '"')
    expect(seen).not.toHaveProperty('callerAddonId')
  })

  it('integrations: a spoofed callerAddonId never reaches get', async () => {
    const seen = await seenByProvider('integrations', 'get', { id: 'int_0001' })
    expect(seen).toEqual({ id: 'int_0001' })
  })

  it('device-manager: a spoofed callerAddonId never reaches persistConfig / loadConfig', async () => {
    const seen = await seenByProvider('device-manager', 'loadConfig', { deviceId: 1 })
    expect(seen).toEqual({ deviceId: 1 })
  })

  it('device-history: a spoofed callerAddonId never reaches the provider', async () => {
    const seen = await seenByProvider('device-history', 'declareSeries', {
      name: 'x',
      subjectKind: 'device',
      kind: 'gauge',
      displayName: 'X',
      ingest: 'points',
    })
    expect(seen).not.toHaveProperty('callerAddonId')
  })

  it('notification-send: a spoofed callerAddonId never reaches raise or cancel (planning#1504)', async () => {
    const raise = await seenByProvider('notification-send', 'raise', {
      occurrenceKey: 'k',
      recipients: [{ kind: 'user', userId: 'u1' }],
      title: 't',
      body: 'b',
    })
    expect(raise).not.toHaveProperty('callerAddonId')
    const cancel = await seenByProvider('notification-send', 'cancel', { occurrenceKeys: ['k'] })
    expect(cancel).not.toHaveProperty('callerAddonId')
  })

  it('notification-answers: a session cannot state it is the notification centre (planning#1504)', async () => {
    const deliver = await seenByProvider('notification-answers', 'deliver', {
      addonId: 'owner-addon',
      answerId: 'a1',
      kind: 'step',
      occurrenceKey: 'k',
      userId: 'u1',
      stepId: 'w:1',
      choiceId: 'a',
      answeredAt: 1,
      attempt: 1,
    })
    expect(deliver).toMatchObject({ answerId: 'a1', stepId: 'w:1' })
    expect(deliver).not.toHaveProperty('callerAddonId')
  })

  it('services: a session cannot read for a person as the notification centre (planning#1662)', async () => {
    const asked = await seenByProvider('services', 'readForOwner', { userId: 'u1', refs: [] })
    expect(asked).toMatchObject({ userId: 'u1' })
    expect(asked).not.toHaveProperty('callerAddonId')
  })

  it.each([
    'core-blocks',
    'notification-rules',
  ])('%s: a session cannot ask what names a service as the services door (planning#1662)', async (cap) => {
    const asked = await seenByProvider(cap, 'listServiceMentions', { service: 'tides' })
    expect(asked).toEqual({ service: 'tides' })
  })

  it('notification-audience: a session cannot ask as the notification centre (planning#1589)', async () => {
    const asked = await seenByProvider('notification-audience', 'whoMaySee', {
      addonId: 'owner-addon',
      ids: ['film'],
      userIds: ['u1'],
    })
    expect(asked).toMatchObject({ ids: ['film'], userIds: ['u1'] })
    expect(asked).not.toHaveProperty('callerAddonId')
  })
})
