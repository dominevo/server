/**
 * The widget reload push (planning#1443), end to end through the real relay client and the real
 * registration store: only a registration that declared `widgetPush` is sent to, the one body the
 * relay accepts goes out, and a refusal about the widget token clears that flag and nothing else.
 */
import { type CapCaller, makeInMemoryRecords } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { PersonalPushService } from '../push/personal-push-service.js'
import { personalDevicePushRecordKinds } from '../push/push-record-kinds.js'
import { PushRegistrationStore } from '../push/push-registration-store.js'
import { RelayClient, type RelayFetch } from '../push/relay-client.js'
import { WidgetReloadSender } from '../widgets/widget-reload-sender.js'
import { phoneKey, spyLogger } from './push-test-support.js'

const alice: CapCaller = { userId: 'alice', isAdmin: false }
const DEVICE = 31
const INSTALLATION = 'install-1'
const CREDENTIAL = `rdc_${'c'.repeat(43)}`
const RELAY = 'https://relay.example.com'
const key = phoneKey()

async function setup(answer: { status: number; body?: unknown } = { status: 200 }) {
  const memory = makeInMemoryRecords('provider-personal-devices', { now: () => 1_800_000_000_000 })
  await memory.records.declare(personalDevicePushRecordKinds)
  const store = PushRegistrationStore.of(memory.records)
  const logger = spyLogger()
  const state = { answer }
  const doFetch = vi.fn<RelayFetch>(async () => ({
    status: state.answer.status,
    text: async () => JSON.stringify(state.answer.body ?? {}),
  }))
  const relay = new RelayClient(doFetch)
  const push = new PersonalPushService({
    logger,
    store,
    relay,
    relayBaseUrl: RELAY,
    hubId: async () => 'hub-1',
    device: (id) =>
      id === DEVICE ? { deviceId: id, installationId: INSTALLATION, appVersion: '1' } : null,
    ownerOf: async () => 'alice',
    ownerIsAdmin: async () => false,
    emit: () => undefined,
    now: () => 1_800_000_000_000,
  })
  const sender = new WidgetReloadSender({
    logger,
    store,
    transports: {
      ios: { send: (credential) => relay.sendWidgetReload({ baseUrl: RELAY, credential }) },
    },
    pushLost: (id, reason) => push.pushLost(id, reason),
    widgetTokenLost: (id, why) => push.widgetTokenLost(id, why),
  })
  const register = (extra: { widgetPush?: boolean; voipToken?: string } = {}) =>
    push.registerPush({
      caller: alice,
      deviceId: DEVICE,
      installationId: INSTALLATION,
      platform: 'ios',
      appId: 'app.example.viewer',
      environment: 'production',
      apnsToken: 'ab'.repeat(32),
      publicKeyJwk: key.jwk,
      keyFingerprint: 'fingerprint-1',
      relay: { relayDeviceId: '11111111-1111-4111-8111-111111111111', sendCredential: CREDENTIAL },
      ...extra,
    })
  return { store, logger, state, doFetch, push, sender, register }
}

describe('who is sent to', () => {
  it('a registration without widgetPush is never sent to', async () => {
    const w = await setup()
    await w.register()
    expect(await w.sender.send(DEVICE)).toEqual({ status: 'dropped', reason: 'no-widget-push' })
    expect(w.doFetch).not.toHaveBeenCalled()
  })

  it('a phone with no registration is dropped by name, without a request', async () => {
    const w = await setup()
    expect(await w.sender.send(DEVICE)).toEqual({ status: 'dropped', reason: 'no-registration' })
    expect(w.doFetch).not.toHaveBeenCalled()
  })

  it('sends the one body the relay validates, to the phone credential', async () => {
    const w = await setup()
    await w.register({ widgetPush: true })
    expect(await w.sender.send(DEVICE)).toEqual({ status: 'sent' })
    const [url, init] = w.doFetch.mock.calls[0] ?? []
    expect(url).toBe(`${RELAY}/api/v1/relay/push`)
    expect(init?.headers.authorization).toBe(`Bearer ${CREDENTIAL}`)
    expect(JSON.parse(init?.body ?? '{}')).toEqual({
      payload: { aps: { 'content-changed': true } },
      priority: 5,
      pushType: 'widgets',
    })
  })

  it('updatePush sets and withdraws the flag, and leaves it when absent', async () => {
    const w = await setup()
    await w.register()
    const base = { caller: alice, deviceId: DEVICE, installationId: INSTALLATION }
    await w.push.updatePush({ ...base, widgetPush: true })
    expect((await w.store.get(DEVICE))?.widgetPush).toBe(true)
    await w.push.updatePush({ ...base, apnsToken: 'cd'.repeat(32) })
    expect((await w.store.get(DEVICE))?.widgetPush).toBe(true)
    await w.push.updatePush({ ...base, widgetPush: false })
    expect((await w.store.get(DEVICE))?.widgetPush).toBe(false)
  })
})

describe('what the relay says back', () => {
  const REGISTERED = { widgetPush: true, voipToken: 'aa'.repeat(32) }

  it('410 for the widget token clears that flag only: alert and call stay', async () => {
    const w = await setup({ status: 410, body: { status: 'gone', tokenKind: 'widgets' } })
    await w.register(REGISTERED)
    expect(await w.sender.send(DEVICE)).toEqual({ status: 'dropped', reason: 'widget-token-dead' })
    const row = await w.store.getResolved(DEVICE)
    expect(row?.body.widgetPush).toBeUndefined()
    expect(row?.body.voipToken).toBe('aa'.repeat(32))
    expect(row?.body.state).toBe('active')
    expect(row?.sendCredential).toBe(CREDENTIAL)
  })

  it('422 no-widget-token clears that flag only', async () => {
    const w = await setup({ status: 422, body: { status: 'no-widget-token' } })
    await w.register(REGISTERED)
    expect(await w.sender.send(DEVICE)).toEqual({ status: 'dropped', reason: 'no-widget-token' })
    const row = await w.store.getResolved(DEVICE)
    expect(row?.body.widgetPush).toBeUndefined()
    expect(row?.body.voipToken).toBe('aa'.repeat(32))
    expect(row?.body.state).toBe('active')
  })

  it("a 410 for another token (or an untyped one) is not this push's to act on", async () => {
    const w = await setup({ status: 410, body: { status: 'gone', tokenKind: 'voip' } })
    await w.register(REGISTERED)
    expect((await w.sender.send(DEVICE)).status).toBe('dropped')
    const row = await w.store.getResolved(DEVICE)
    expect(row?.body.widgetPush).toBe(true)
    expect(row?.body.voipToken).toBe('aa'.repeat(32))
    expect(row?.body.state).toBe('active')
  })

  it('400 from a relay that does not know the type keeps the flag and says so once', async () => {
    const w = await setup({ status: 400, body: {} })
    await w.register(REGISTERED)
    expect(await w.sender.send(DEVICE)).toEqual({
      status: 'dropped',
      reason: 'relay-rejected-payload',
    })
    await w.sender.send(DEVICE)
    expect((await w.store.get(DEVICE))?.widgetPush).toBe(true)
    const said = w.logger.warn.mock.calls.filter(([msg]) => String(msg).includes('does not know'))
    expect(said).toHaveLength(1)
  })

  it('a revoked credential ends the phone push as for any other kind', async () => {
    const w = await setup({ status: 403, body: { status: 'revoked' } })
    await w.register(REGISTERED)
    expect(await w.sender.send(DEVICE)).toEqual({ status: 'dropped', reason: 'push-lost' })
    expect((await w.store.get(DEVICE))?.state).toBe('lost')
  })
})
