import { NotificationSchema } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import {
  MAX_COLLAPSE_ID_BYTES,
  PUSH_TTL_SECONDS,
  pushCollapseIdOf,
  pushExpirationOf,
  pushKindOf,
  pushTtlKindOf,
  pushTtlSecondsOf,
} from '../push/push-ttl.js'
import { z } from 'zod'
import { type PushFace, buildRelayPush, type CanonicalNotification } from '../push/push-payload.js'
import { RelayClient, type RelayFetch } from '../push/relay-client.js'
import vector from './fixtures/relay-ttl-vector.json'
import { openEnvelope, phoneKey } from './push-test-support.js'

function note(extra: Partial<CanonicalNotification>): CanonicalNotification {
  return { body: 'x', format: 'text', priority: 3, ...extra }
}

describe('the TTL table', () => {
  it('has one number per kind: doorbell 120 s, motion 5 min, alarm 30 min', () => {
    expect(PUSH_TTL_SECONDS).toEqual({
      alarm: 1800,
      'device-event': 120,
      detection: 300,
      default: 900,
    })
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
    expect(
      pushExpirationOf(note({ metadata: { eventKind: 'device-event' } }), 1_800_000_000_999),
    ).toBe(1_800_000_120)
  })
})

describe('the collapse id', () => {
  it('is rule + device, and absent when either is missing', () => {
    const doorbell = { eventKind: 'device-event', ruleId: '7' }
    expect(pushCollapseIdOf(note({ deviceId: 12, metadata: doorbell }))).toBe('7:12')
    expect(pushCollapseIdOf(note({ deviceId: 12 }))).toBeUndefined()
    expect(pushCollapseIdOf(note({ metadata: { ruleId: '7' } }))).toBeUndefined()
  })

  it('keeps two detections of one rule and camera apart, and an update of one together', () => {
    const detection = { eventKind: 'detection', ruleId: '7' }
    const of = (eventId?: string) =>
      pushCollapseIdOf(
        note({
          deviceId: 12,
          metadata: detection,
          ...(eventId ? { eventId } : {}),
        }),
      )
    expect(of('a')).toBe('7:12:a')
    expect(of('a')).toBe(of('a'))
    expect(of('b')).not.toBe(of('a'))
    expect(of()).toBeUndefined()
    expect(pushCollapseIdOf(note({ deviceId: 12, metadata: { ...detection, trackId: 9 } }))).toBe(
      '7:12:9',
    )
  })

  it('is hashed under the APNs 64-byte limit when the rule id is long', () => {
    const id = pushCollapseIdOf(
      note({
        deviceId: 1,
        metadata: { eventKind: 'device-event', ruleId: 'r'.repeat(200) },
      }),
    )
    expect(Buffer.byteLength(id ?? '', 'utf8')).toBeLessThanOrEqual(MAX_COLLAPSE_ID_BYTES)
    expect(id).toMatch(/^h:[0-9a-f]{32}$/)
  })

  it.each([
    ['a space', 'front door'],
    ['non-ASCII', 'porta-è'],
    ['a control character', 'a\tb'],
  ])('is hashed when the rule id has %s, the relay refuses such an id', (_label, ruleId) => {
    const id = pushCollapseIdOf(
      note({ deviceId: 3, metadata: { eventKind: 'device-event', ruleId } }),
    )
    expect(id).toMatch(/^h:[0-9a-f]{32}$/)
    expect(id).toMatch(/^[\x21-\x7e]{1,64}$/)
  })

  it('hashes a detection event id with a space, and the same input gives the same id', () => {
    const of = () =>
      pushCollapseIdOf(
        note({
          deviceId: 3,
          eventId: 'event one',
          metadata: { eventKind: 'detection', ruleId: '7' },
        }),
      )
    expect(of()).toMatch(/^h:[0-9a-f]{32}$/)
    expect(of()).toBe(of())
  })
})

const VectorFaceSchema = z.object({ id: z.string(), name: z.string(), color: z.string() })

function faceOf(c: object): { face?: PushFace } {
  const parsed = VectorFaceSchema.safeParse('bucket' in c ? c.bucket : undefined)
  return parsed.success ? { face: { ...parsed.data, glyph: 'home' } } : {}
}

describe('the shared relay vector (also run by the relay)', () => {
  const key = phoneKey()
  it.each(vector.cases)('hub builds exactly the wire body for: $name', async (c) => {
    const built = await buildRelayPush({
      notification: NotificationSchema.parse(c.notification),
      ...faceOf(c),
      publicKeyJwk: key.jwk,
      keyFingerprint: 'FP',
      threadId: 'phone-fallback',
      notificationId: 'dlv_Aa0Bb1Cc2Dd3Ee4Ff5Gg6H',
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
    expect({
      ...wire,
      payload: {
        ...wire.payload,
        e: 'ENVELOPE',
        n: wire.payload.n === 'dlv_Aa0Bb1Cc2Dd3Ee4Ff5Gg6H' ? 'N' : wire.payload.n,
      },
    }).toEqual(c.relayBody)
    expect(openEnvelope(built.payload.e, key.privateKey)).toMatchObject({
      exp: c.sealedExp,
    })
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

  it('a retry that also fails is returned and remembers nothing', async () => {
    const bodies: Record<string, unknown>[] = []
    const first = vi.fn()
    const bare400: RelayFetch = async (_url, init) => {
      bodies.push(JSON.parse(init.body ?? '{}'))
      return bodies.length === 1
        ? { status: 400, text: async () => JSON.stringify({ message: ['x'] }) }
        : { status: 502, text: async () => '{}' }
    }
    const failing = new RelayClient(bare400, { onCollapseUnsupported: first })
    expect(await failing.send(request)).toMatchObject({
      kind: 'failed',
      status: 502,
    })
    expect(first).not.toHaveBeenCalled()
    await failing.send(request)
    expect(bodies.map((b) => 'collapseId' in b)).toEqual([true, false, true])
  })

  it('forgets a relay after an hour and says once per memo that collapse is off', async () => {
    let now = 0
    const bodies: Record<string, unknown>[] = []
    const doFetch: RelayFetch = async (_url, init) => {
      const body: Record<string, unknown> = JSON.parse(init.body ?? '{}')
      bodies.push(body)
      return 'collapseId' in body
        ? { status: 400, text: async () => JSON.stringify({ message: ['x'] }) }
        : { status: 200, text: async () => '{}' }
    }
    const onOff = vi.fn()
    const client = new RelayClient(doFetch, {
      onCollapseUnsupported: onOff,
      now: () => now,
    })
    await client.send(request)
    await client.send(request)
    expect(onOff).toHaveBeenCalledTimes(1)
    expect(onOff).toHaveBeenCalledWith(request.baseUrl)
    now = 60 * 60 * 1000 + 1
    await client.send(request)
    expect(bodies.map((b) => 'collapseId' in b)).toEqual([true, false, false, true, false])
  })

  it('sends again without collapseId on a bare validation 400, and stops sending it', async () => {
    const bodies: Record<string, unknown>[] = []
    const doFetch: RelayFetch = async (_url, init) => {
      const body: Record<string, unknown> = JSON.parse(init.body ?? '{}')
      bodies.push(body)
      return 'collapseId' in body
        ? {
            status: 400,
            text: async () =>
              JSON.stringify({
                message: ['property collapseId should not exist'],
              }),
          }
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
      text: async () =>
        JSON.stringify({
          status: 'invalid-payload',
          problems: ['e must be a non-empty string'],
        }),
    })
    expect(await new RelayClient(doFetch).send(request)).toEqual({
      kind: 'invalid-payload',
      problems: ['e must be a non-empty string'],
    })
  })
})

describe('what a phone is told about the push (planning#1282 P4)', () => {
  it('names the event kind first, then the category, else nothing; ttl is the table value of its kind', () => {
    const doorbell = note({ metadata: { eventKind: 'device-event' }, category: 'detections' })
    expect(pushKindOf(doorbell)).toBe('device-event')
    expect(pushTtlSecondsOf(doorbell)).toBe(120)
    expect(pushKindOf(note({ category: 'alarm' }))).toBe('alarm')
    expect(pushTtlSecondsOf(note({ category: 'alarm' }))).toBe(1800)
    expect(pushKindOf(note({}))).toBeUndefined()
    expect(pushTtlSecondsOf(note({}))).toBe(900)
  })
})
