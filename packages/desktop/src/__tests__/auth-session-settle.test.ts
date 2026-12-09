import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AUTH_SESSION_TIMEOUT_MS, createAuthSessionSettler } from '../role/auth-session-settle'

describe('auth session settler', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('resolves failed/timeout and closes the window when nobody finishes the sign-in', () => {
    const resolve = vi.fn()
    const onTimeout = vi.fn()
    createAuthSessionSettler(resolve, onTimeout)
    vi.advanceTimersByTime(AUTH_SESSION_TIMEOUT_MS - 1)
    expect(resolve).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(resolve).toHaveBeenCalledWith({ status: 'failed', reason: 'timeout' })
    expect(onTimeout).toHaveBeenCalledTimes(1)
  })

  it('a result before the deadline wins and disarms the timeout', () => {
    const resolve = vi.fn()
    const onTimeout = vi.fn()
    const s = createAuthSessionSettler(resolve, onTimeout)
    s.settle({ status: 'completed', callbackUrl: 'dominevo://auth-callback?state=x' })
    s.settle({ status: 'cancelled' })
    vi.advanceTimersByTime(AUTH_SESSION_TIMEOUT_MS * 2)
    expect(resolve).toHaveBeenCalledTimes(1)
    expect(resolve).toHaveBeenCalledWith({
      status: 'completed',
      callbackUrl: 'dominevo://auth-callback?state=x',
    })
    expect(onTimeout).not.toHaveBeenCalled()
  })
})
