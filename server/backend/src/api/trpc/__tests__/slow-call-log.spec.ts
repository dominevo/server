/**
 * A slow tRPC call on the hub must leave one log line, so a slow hub can be
 * told apart from a slow network. These tests pin what the line carries and —
 * more importantly — what it must never carry: the call input, which can hold
 * a secret.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SlowCall } from '../slow-call-log.js'
import { logSlowCall, SLOW_CALL_MS } from '../slow-call-log.js'
import { createCallerFactory, publicProcedure, trpcRouter } from '../trpc.middleware.js'

function slowCall(overrides: Partial<SlowCall> = {}): SlowCall {
  return {
    path: 'intercom.startSession',
    type: 'query',
    durationMs: SLOW_CALL_MS,
    ok: true,
    readInput: async () => ({ deviceId: 102 }),
    ...overrides,
  }
}

describe('logSlowCall', () => {
  it('writes nothing below the bound and does not read the input', async () => {
    const info = vi.fn()
    const readInput = vi.fn(async () => ({ deviceId: 102 }))
    await logSlowCall({ info }, slowCall({ durationMs: SLOW_CALL_MS - 1, readInput }))
    expect(info).not.toHaveBeenCalled()
    expect(readInput).not.toHaveBeenCalled()
  })

  it('writes exactly one line at the bound, with path, type, durationMs, ok, time since start and device tags', async () => {
    const info = vi.fn()
    const readInput = vi.fn(async () => ({ deviceId: 102 }))
    await logSlowCall({ info }, slowCall({ durationMs: SLOW_CALL_MS, readInput }), () => 41_500)
    expect(info).toHaveBeenCalledTimes(1)
    expect(info).toHaveBeenCalledWith('slow call', {
      tags: { deviceId: 102 },
      meta: {
        path: 'intercom.startSession',
        type: 'query',
        durationMs: SLOW_CALL_MS,
        ok: true,
        sinceStartMs: 41_500,
      },
    })
  })

  it('rounds the duration to a whole number', async () => {
    const info = vi.fn()
    await logSlowCall({ info }, slowCall({ durationMs: 2_500.4 }))
    expect(info.mock.calls[0]?.[1]).toMatchObject({ meta: { durationMs: 2500 } })
  })

  it('never writes a subscription, whatever its duration', async () => {
    const info = vi.fn()
    const readInput = vi.fn(async () => ({ deviceId: 102 }))
    await logSlowCall({ info }, slowCall({ type: 'subscription', durationMs: 60_000, readInput }))
    expect(info).not.toHaveBeenCalled()
    expect(readInput).not.toHaveBeenCalled()
  })

  it('still writes the line with empty tags when readInput throws', async () => {
    const info = vi.fn()
    const readInput = vi.fn(async (): Promise<never> => {
      throw new Error('input already consumed')
    })
    await logSlowCall({ info }, slowCall({ readInput }), () => 900)
    expect(info).toHaveBeenCalledTimes(1)
    expect(info).toHaveBeenCalledWith('slow call', {
      tags: {},
      meta: {
        path: 'intercom.startSession',
        type: 'query',
        durationMs: SLOW_CALL_MS,
        ok: true,
        sinceStartMs: 900,
      },
    })
  })

  it('keeps the input out of the line — it can hold a secret', async () => {
    const info = vi.fn()
    const readInput = vi.fn(async () => ({ deviceId: 102, secret: 'hunter2-token' }))
    await logSlowCall({ info }, slowCall({ readInput }))
    expect(info).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(info.mock.calls)).not.toContain('hunter2-token')
  })

  it('does not throw when there is no logger', async () => {
    await expect(logSlowCall(null, slowCall())).resolves.toBeUndefined()
    await expect(logSlowCall(undefined, slowCall())).resolves.toBeUndefined()
  })
})

describe('every procedure of the hub', () => {
  afterEach(() => vi.restoreAllMocks())

  it('leaves the line when its answer took long, and none when it was quick', async () => {
    const info = vi.fn()
    const clock = vi.spyOn(performance, 'now')
    const router = trpcRouter({ slow: publicProcedure.query(() => 'done') })
    const caller = createCallerFactory(router)({
      user: null,
      logger: { info, warn: vi.fn() },
    })
    clock.mockReturnValueOnce(0).mockReturnValueOnce(SLOW_CALL_MS - 1)
    expect(await caller.slow()).toBe('done')
    clock.mockReturnValueOnce(0).mockReturnValueOnce(SLOW_CALL_MS + 500)
    expect(await caller.slow()).toBe('done')
    await vi.waitFor(() => expect(info).toHaveBeenCalledTimes(1))
    expect(info.mock.calls[0]?.[1]).toMatchObject({ meta: { path: 'slow', durationMs: 2500 } })
  })
})
