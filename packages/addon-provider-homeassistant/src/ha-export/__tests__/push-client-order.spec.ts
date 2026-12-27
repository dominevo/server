/**
 * One client, one POST at a time, newest value last.
 *
 * Two overlapping POSTs can land in either order. When the older one landed last, the receiver kept
 * the old value and the dedup cache, which already held the new one, suppressed every repair.
 *
 * The fake receiver applies a message when its POST COMPLETES, as a slow network does.
 *
 * Disarm: make `enqueue` start its task without waiting for `tail` and the slow-POST and split-batch tests fail; drop
 * `forget` and "a value that did not land" fails; queue every heartbeat and "stays bounded" fails.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BATCH_FLUSH_MS, HEARTBEAT_INTERVAL_MS, PushClient } from '../push-client.js'
import { PushHttpError, postToHomeAssistant } from '../push-failure.js'
import type { PushMessage } from '../types.js'

const POST_TIMEOUT_MS = 10_000
const log = { debug: vi.fn(), info: vi.fn(), warn: vi.fn() }
const ALARM = 'dominevo/dominevo-10/alarm_panel'

const delay = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

/** A receiver whose n-th POST behaves as `answers[n]` says; later ones land at once. */
function receiver(answers: readonly ((message: PushMessage) => Promise<void>)[]) {
  const state = new Map<string, string>()
  const started: PushMessage[] = []
  let inFlight = 0
  let maxInFlight = 0
  const client = new PushClient({
    logger: log,
    brokerId: 'hae_001',
    transport: async (message) => {
      const answer = answers[started.length]
      started.push(message)
      inFlight += 1
      maxInFlight = Math.max(maxInFlight, inFlight)
      try {
        await answer?.(message)
        if (message.type !== 'batch') return
        for (const item of message.items) {
          if (item.type === 'state_update') state.set(item.topic, item.value)
        }
      } finally {
        inFlight -= 1
      }
    },
  })
  return { client, state, started, maxInFlight: () => maxInFlight }
}

describe('PushClient ordering', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('an older batch still in flight never lands after a newer one', async () => {
    const r = receiver([() => delay(5_000), () => delay(10)])
    r.client.publishState(ALARM, 'armed_away')
    await vi.advanceTimersByTimeAsync(BATCH_FLUSH_MS)
    r.client.publishState(ALARM, 'disarmed')
    await vi.advanceTimersByTimeAsync(20_000)
    expect(r.state.get(ALARM)).toBe('disarmed')
    expect(r.maxInFlight()).toBe(1)
    await r.client.dispose()
  })

  it('a newer value waits for both halves of a batch that was too large', async () => {
    const tooLarge = async (): Promise<void> => {
      throw new PushHttpError(413, '')
    }
    const r = receiver([tooLarge, () => delay(5_000), () => delay(5_000)])
    r.client.publishState(ALARM, 'armed_away')
    r.client.publishState('other', '1')
    await vi.advanceTimersByTimeAsync(BATCH_FLUSH_MS)
    r.client.publishState(ALARM, 'disarmed')
    await vi.advanceTimersByTimeAsync(20_000)
    expect(r.state.get(ALARM)).toBe('disarmed')
    expect(r.state.get('other')).toBe('1')
    expect(r.maxInFlight()).toBe(1)
    await r.client.dispose()
  })

  it('stays bounded behind a POST that times out, and sends the newest value after it', async () => {
    const r = receiver([
      async () => {
        await delay(POST_TIMEOUT_MS)
        throw new DOMException('timed out', 'TimeoutError')
      },
      () => delay(4 * HEARTBEAT_INTERVAL_MS),
    ])
    r.client.start()
    r.client.publishState(ALARM, 'value-first')
    await vi.advanceTimersByTimeAsync(BATCH_FLUSH_MS)
    for (let i = 0; i < 50; i += 1) {
      r.client.publishState(ALARM, `value-${i}`)
      await vi.advanceTimersByTimeAsync(2 * BATCH_FLUSH_MS)
    }
    // The slow POST ends at about 131 s; four heartbeats came due behind it.
    await vi.advanceTimersByTimeAsync(40_000)
    expect(r.maxInFlight()).toBe(1)
    expect(r.state.get(ALARM)).toBe('value-49')
    const batches = r.started.filter((message) => message.type === 'batch')
    // The one that timed out, the slow one, and ONE for everything published behind it.
    expect(batches).toHaveLength(3)
    expect(batches.at(-1)).toMatchObject({ items: [{ topic: ALARM, value: 'value-49' }] })
    expect(r.started.filter((message) => message.type === 'heartbeat')).toHaveLength(1)
    await r.client.dispose()
  })

  it('a value that did not land is not published: the next pass sends it again', async () => {
    const r = receiver([
      async () => {
        throw new Error('connection reset')
      },
    ])
    r.client.publishState(ALARM, 'disarmed')
    await r.client.flush()
    expect(r.state.has(ALARM)).toBe(false)
    r.client.publishState(ALARM, 'disarmed')
    await r.client.flush()
    expect(r.state.get(ALARM)).toBe('disarmed')
    await r.client.dispose()
  })

  it('flush waits for a batch the timer already took, so the pass sees how it ended', async () => {
    const r = receiver([
      async () => {
        await delay(3_000)
        throw new Error('connection reset')
      },
    ])
    r.client.publishState(ALARM, 'disarmed')
    await vi.advanceTimersByTimeAsync(BATCH_FLUSH_MS)
    const healthyAfterFlush = r.client.flush().then(() => r.client.healthy)
    await vi.advanceTimersByTimeAsync(3_000)
    expect(await healthyAfterFlush).toBe(false)
    await r.client.dispose()
  })

  it('sends nothing that was still queued when the link was closed', async () => {
    const r = receiver([() => delay(3_000)])
    r.client.publishState(ALARM, 'armed_away')
    await vi.advanceTimersByTimeAsync(BATCH_FLUSH_MS)
    r.client.publishState(ALARM, 'disarmed')
    void r.client.flush()
    await r.client.dispose()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(r.started).toHaveLength(1)
  })
})

describe('postToHomeAssistant', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('bounds every POST, which is what keeps one hung POST from holding the queue', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout')
    const fetched = vi.fn(async (_url: string, _init: RequestInit) => new Response('{}'))
    vi.stubGlobal('fetch', fetched)
    await postToHomeAssistant('http://192.0.2.5:8123', 'token', {})
    expect(timeout).toHaveBeenCalledWith(POST_TIMEOUT_MS)
    expect(fetched.mock.calls[0]?.[1].signal).toBe(timeout.mock.results[0]?.value)
  })
})
