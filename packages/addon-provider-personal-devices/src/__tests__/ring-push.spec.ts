import { describe, expect, it } from 'vitest'
import {
  RING_EXPIRY_GRACE_SECONDS,
  RingRequestError,
  type RingRequest,
  buildRingPush,
  ringApnsHeaders,
  ringWireOf,
} from '../push/ring-push.js'
import { openEnvelope, phoneKey } from './push-test-support.js'

function ring(extra: Partial<RingRequest> = {}): RingRequest {
  return {
    operation: 'ring',
    callId: 'evt-42',
    deviceId: 7,
    displayName: '  Front door  ',
    expiresAtMs: 1_700_000_030_500,
    ...extra,
  }
}

describe('ring push (planning#972 spike)', () => {
  it('seals the ring for the phone and sends nothing in the clear but its id', async () => {
    const key = phoneKey()
    const built = await buildRingPush({
      ring: ring({ hubId: 'hub-a' }),
      appId: 'app.example.viewer',
      publicKeyJwk: key.jwk,
    })
    expect(Object.keys(built.payload).sort()).toEqual(['e', 'n'])
    expect(built.payload.n).toBe('evt-42')
    expect(openEnvelope(built.payload.e, key.privateKey)).toEqual({
      ring: {
        v: 1,
        op: 'ring',
        cid: 'evt-42',
        dev: 7,
        nam: 'Front door',
        hub: 'hub-a',
        exp: 1_700_000_030_500,
      },
    })
  })

  it('is a call push: its own type, the call topic, top priority, a short expiry', () => {
    expect(ringApnsHeaders('app.example.viewer', 1_700_000_030_500)).toEqual({
      'apns-push-type': 'voip',
      'apns-topic': 'app.example.viewer.voip',
      'apns-priority': '10',
      'apns-expiration': String(1_700_000_031 + RING_EXPIRY_GRACE_SECONDS),
    })
  })

  it('carries a reason only on a cancel', () => {
    expect(ringWireOf(ring({ cancelReason: 'timeout' }))).not.toHaveProperty('rsn')
    expect(
      ringWireOf(ring({ operation: 'cancel', cancelReason: 'answered-elsewhere' })),
    ).toMatchObject({ op: 'cancel', rsn: 'answered-elsewhere' })
  })

  it('refuses what the phone would refuse, by field', () => {
    const fieldOf = (run: () => unknown): string => {
      try {
        run()
      } catch (err: unknown) {
        return err instanceof RingRequestError ? err.field : 'other'
      }
      return 'none'
    }
    expect(fieldOf(() => ringWireOf(ring({ callId: 'a/../b' })))).toBe('callId')
    expect(fieldOf(() => ringWireOf(ring({ deviceId: 0 })))).toBe('deviceId')
    expect(fieldOf(() => ringWireOf(ring({ hubId: 'https://x/y' })))).toBe('hubId')
    expect(fieldOf(() => ringApnsHeaders('bad id', 1))).toBe('appId')
    expect(fieldOf(() => ringWireOf(ring()))).toBe('none')
  })
})
