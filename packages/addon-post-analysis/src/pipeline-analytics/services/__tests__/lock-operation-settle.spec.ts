import { describe, expect, it } from 'vitest'
import { makeLogRecorder } from '../../__tests__/test-helpers.js'
import { LOCK_SETTLE_BOUND_MS, settleLockOperation } from '../lock-operation-settle.js'

const AT = 1_700_000_000_000
const alice = { kind: 'lock-user', userRef: '3', name: 'Alice', method: 'pin', source: 'matter' }
const bob = { kind: 'lock-user', userRef: '4', name: 'Bob', method: 'pin', source: 'matter' }
const op = (principal: typeof alice, at: number) => ({ operation: 'unlock', at, principal })

/** A virtual clock: sleeping advances it, and `onRead` decides what the re-read returns. */
function ports(readAt: (readIndex: number) => Record<string, unknown> | null) {
  const rec = makeLogRecorder()
  let clock = 0
  let reads = 0
  return {
    rec,
    reads: () => reads,
    ports: {
      readSlices: async () => {
        reads += 1
        return readAt(reads)
      },
      sleep: async (ms: number) => {
        clock += ms
      },
      now: () => clock,
      logger: rec.logger,
    },
  }
}

describe('settleLockOperation', () => {
  const staleSlice = { state: 'unlocked', lastOperation: op(alice, AT - 60_000) }

  it('adopts the operation that arrives after the state edge (the Matter race)', async () => {
    const h = ports((n) =>
      n < 3
        ? { 'lock-control': staleSlice }
        : { 'lock-control': { state: 'unlocked', lastOperation: op(bob, AT + 300) } },
    )
    const out = await settleLockOperation(h.ports, {
      deviceId: 7,
      capName: 'lock-control',
      slice: staleSlice,
      eventTs: AT,
    })
    expect(out.lastOperation).toEqual(op(bob, AT + 300))
    expect(out.state).toBe('unlocked')
  })

  it('gives up at the bound, keeps the slice and says so with the device tag', async () => {
    const h = ports(() => ({ 'lock-control': staleSlice }))
    const out = await settleLockOperation(h.ports, {
      deviceId: 7,
      capName: 'lock-control',
      slice: staleSlice,
      eventTs: AT,
    })
    expect(out).toBe(staleSlice)
    expect(h.reads()).toBeLessThanOrEqual(LOCK_SETTLE_BOUND_MS / 100)
    expect(JSON.stringify(h.rec.entries)).toContain('"deviceId":7')
  })

  it('does not wait for a lock that reports no operation, or a current one, or another cap', async () => {
    const h = ports(() => null)
    const fresh = { state: 'unlocked', lastOperation: op(alice, AT) }
    for (const [cap, slice] of [
      ['lock-control', { state: 'unlocked' }],
      ['lock-control', fresh],
      ['switch', staleSlice],
    ] as const) {
      expect(
        await settleLockOperation(h.ports, { deviceId: 7, capName: cap, slice, eventTs: AT }),
      ).toBe(slice)
    }
    expect(h.reads()).toBe(0)
  })
})
