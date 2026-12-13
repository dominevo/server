/**
 * A rule saved while its owner could post to a bucket is re-judged at DISPATCH: a grant revoked
 * afterwards must stop the send, loudly (planning#1042, fail closed).
 *
 * Disarm: drop the `bucketGate` call in `NcDispatcher.deliver` -> the revoked and the unreadable
 * cases send.
 */
import { describe, expect, it } from 'vitest'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import { type BucketGateVerdict, NcDispatcher, type NcSendInput } from '../dispatcher.js'
import type { NcOutboxEntry } from '../outbox.js'

const T0 = 1_787_331_449_282
const TARGET = 'bucket:fam'

const entry: NcOutboxEntry = {
  id: 'rule-1:trk-1:bucket:fam',
  ruleId: 'rule-1',
  targetId: TARGET,
  deviceId: 101,
  recordKind: 'object-event',
  recordId: 'ev-1',
  trackId: 'trk-1',
  status: 'pending',
  attempts: 0,
  nextAttemptAt: 0,
  createdAt: T0,
  updatedAt: T0,
  payload: {
    ruleName: 'Person at gate',
    delivery: 'immediate',
    priority: 3,
    media: 'none',
    subject: {
      deviceId: 101,
      trackId: 'trk-1',
      eventId: 'ev-1',
      className: 'person',
      zones: [],
      timestamp: T0,
    },
  },
}

function setup(gate: (ruleId: string, targetId: string) => Promise<BucketGateVerdict>) {
  const sends: NcSendInput[] = []
  const warns: string[] = []
  const logger = makeSilentLogger()
  const dispatcher = new NcDispatcher({
    logger: { ...logger, warn: (m: string) => void warns.push(m), child: () => logger },
    listTargets: async () => [
      { id: TARGET, addonId: 'personal', name: 'Family', kind: 'dominevo-bucket', enabled: true },
    ],
    send: async (input) => {
      sends.push(input)
      return { success: true }
    },
    getMediaForOwner: async () => [],
    getDeviceName: async () => 'Gate',
    bucketGate: gate,
    now: () => T0,
    sleep: async () => undefined,
  })
  return { sends, warns, dispatcher }
}

describe('bucket gate at dispatch', () => {
  it('sends when the rule owner can still use the bucket', async () => {
    const { sends, dispatcher } = setup(async () => ({ allowed: true }))
    expect((await dispatcher.deliver(entry)).ok).toBe(true)
    expect(sends).toHaveLength(1)
  })

  it('refuses permanently and says why when the owner lost the bucket', async () => {
    const { sends, warns, dispatcher } = setup(async () => ({
      allowed: false,
      reason: 'owner-cannot-use-bucket',
      permanent: true,
    }))
    const result = await dispatcher.deliver(entry)
    expect(result.ok).toBe(false)
    expect(result.ok === false && result.permanent).toBe(true)
    expect(sends).toHaveLength(0)
    expect(warns.some((w) => w.includes('bucket'))).toBe(true)
  })

  it('fails closed, and retryable, when the answer is unreadable', async () => {
    const { sends, dispatcher } = setup(async () => {
      throw new Error('cap down')
    })
    const result = await dispatcher.deliver(entry)
    expect(result.ok).toBe(false)
    expect(result.ok === false && result.permanent).not.toBe(true)
    expect(sends).toHaveLength(0)
  })
})
