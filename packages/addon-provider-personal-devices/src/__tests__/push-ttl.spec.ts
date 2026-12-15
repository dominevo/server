import { describe, expect, it } from 'vitest'
import {
  MAX_COLLAPSE_ID_BYTES,
  PUSH_TTL_SECONDS,
  pushCollapseIdOf,
  pushExpirationOf,
  pushTtlKindOf,
} from '../push/push-ttl.js'
import { buildRelayPush, type CanonicalNotification } from '../push/push-payload.js'
import { RelayClient, type RelayFetch } from '../push/relay-client.js'
import vector from './fixtures/relay-ttl-vector.json'
import { openEnvelope, phoneKey } from './push-test-support.js'

function note(extra: Partial<CanonicalNotification>): CanonicalNotification {
  return { body: 'x', format: 'text', priority: 3, ...extra }
}

describe('the TTL table', () => {
  it('has one number per kind: doorbell 60 s, motion 5 min, alarm 30 min', () => {
    expect(PUSH_TTL_SECONDS).toEqual({ alarm: 1800, 'device-event': 60, detection: 300, default: 900 })
  })

  it.each([
    [{ category: 'alarm' as const }, 'alarm'],
    [{ metadata: { eventKind: 'device-event' } }, 'device-event'],
    [{ metadata: { eventKind: 'detection' } }, 'detection'],
    [{ metadata: { eventKind: 'audio' } }, 'detection'],
    [{ metadata: { eventKind: 'summary' } }, 'default'],
    [{ metadata: { eventKind: 'not-a-kind' } }, 'default'],
    [{}, 'default'],
  ])('classifies %j as %s', (extra, kind) => {
    expect(pushTtlKindOf(note(extra))).toBe(kind)
  })

  it('expires in whole epoch seconds after now', () => {
    expect(pushExpirationOf(note({ metadata: { eventKind: 'device-event' } }), 1_800_000_000_999)).toBe(
      1_800_000_060,
    )
  })
})

describe('the collapse id', () => {
  it('is rule + device, and absent when either is missing', () => {
    expect(pushCollapseIdOf(note({ deviceId: 12, metadata: { ruleId: '7' } }))).toBe('7:12')
    expect(pushCollapseIdOf(note({ deviceId: 12 }))).toBeUndefined()
    expect(pushCollapseIdOf(note({ metadata: { ruleId: '7' } }))).toBeUndefined()
  })

  it('is hashed under the APNs 64-byte limit when the rule id is long', () => {
    const id = pushCollapseIdOf(note({ deviceId: 1, metadata: { ruleId: 'r'.repeat(200) } }))
    expect(Buffer.byteLength(id ?? '', 'utf8')).toBeLessThanOrEqual(MAX_COLLAPSE_ID_BYTES)
    expect(id).toMatch(/^h:[0-9a-f]{32}$/)
  })
})

describe('the shared relay vector (also run by the relay)', () => {
  const key = phoneKey()
  it.each(vector.cases)('hub builds exactly the wire body for: $name', async (c) => {
    const built = await buildRelayPush({
      notification: note(c.notification as Partial<CanonicalNotification>),
      publicKeyJwk: key.jwk,
      keyFingerprint: 'FP',
      threadId: 'phone-fallback',
      notificationId: 'N',
      nowMs: vector.nowMs,
    })
    const calls: string[] = []
    const doFetch: RelayFetch = async (_url, init) => {
      calls.push(init.body ?? '')
      return { status: 200, text: async () => '{}' }
    }
    await new RelayClient(doFetch).send({
      baseUrl: 'https://relay.example.com',
      credential: 'rdc_x',
      payload: built.payload,
      priority: built.priority,
      expiration: built.expiration,
      ...(built.collapseId === undefined ? {} : { collapseId: built.collapseId }),
    })
    const wire = JSON.parse(calls[0] ?? '{}')
    expect({ ...wire, payload: { ...wire.payload, e: 'ENVELOPE' } }).toEqual(c.relayBody)
    expect(openEnvelope(built.payload.e, key.privateKey)).toMatchObject({ exp: c.sealedExp })
  })
})

describe('RelayClient and a relay without R0', () => {
  const request = {
    baseUrl: 'https://old.example.com',
    credential: 'rdc_x',
    payload: { aps: {}, e: 'e', n: 'n', f: 'f' },
    priority: 10 as const,
    expiration: 1,
    collapseId: '7:12',
  }

  it('sends again without collapseId on a bare validation 400, and stops sending it', async () => {
    const bodies: Record<string, unknown>[] = []
    const doFetch: RelayFetch = async (_url, init) => {
      const body: Record<string, unknown> = JSON.parse(init.body ?? '{}')
      bodies.push(body)
      return 'collapseId' in body
        ? { status: 400, text: async () => JSON.stringify({ message: ['property collapseId should not exist'] }) }
        : { status: 200, text: async () => '{}' }
    }
    const client = new RelayClient(doFetch)
    expect(await client.send(request)).toEqual({ kind: 'sent' })
    expect(await client.send(request)).toEqual({ kind: 'sent' })
    expect(bodies.map((b) => 'collapseId' in b)).toEqual([true, false, false])
  })

  it("does not retry the relay's own invalid-payload answer", async () => {
    const doFetch: RelayFetch = async () => ({
      status: 400,
      text: async () => JSON.stringify({ status: 'invalid-payload', problems: ['e must be a non-empty string'] }),
    })
    expect(await new RelayClient(doFetch).send(request)).toEqual({
      kind: 'invalid-payload',
      problems: ['e must be a non-empty string'],
    })
  })
})
