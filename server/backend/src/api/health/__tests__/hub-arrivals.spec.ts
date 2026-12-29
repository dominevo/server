/** What the hub has seen of the way calls from home reach it (D1313). */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_AUTH_NETWORK_POLICY } from '../../../auth/auth-network-policy.js'
import { createHubArrivals, type HubArrivals, type HubPlaces } from '../hub-arrivals.js'

const PLACES: HubPlaces = {
  own: new Set(['192.168.10.20']),
  gateways: new Set(['192.168.10.1']),
}

const opened: HubArrivals[] = []
afterEach(() => {
  for (const arrivals of opened.splice(0)) arrivals.stop()
  vi.useRealTimers()
})

function watch(readPlaces: () => Promise<HubPlaces>) {
  const logger = { warn: vi.fn() }
  const arrivals = createHubArrivals({
    readPlaces,
    network: DEFAULT_AUTH_NETWORK_POLICY,
    logger,
  })
  opened.push(arrivals)
  const from = (remoteAddress: string, headers: Record<string, string> = {}) =>
    arrivals.of(Object.assign(Object.create(null), { headers, socket: { remoteAddress } }))
  return { arrivals, from, logger }
}

const settled = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

describe('createHubArrivals', () => {
  it('knows nothing of calls from home before one came', async () => {
    const { arrivals, from } = watch(async () => PLACES)
    await settled()
    from('203.0.113.7')
    from('192.168.10.20')
    from('100.64.10.31')
    from('192.168.10.1', { 'x-forwarded-for': '192.168.10.31' })
    from('127.0.0.1')
    expect(arrivals.homeThroughGateway()).toBeUndefined()
  })

  it('says that they come through the gateway when that is what it saw', async () => {
    const { arrivals, from } = watch(async () => PLACES)
    await settled()
    expect(from('192.168.10.1')).toEqual({ via: 'other', sharedBy: 'gateway' })
    expect(arrivals.homeThroughGateway()).toBe(true)
  })

  it('one caller who came directly from home says that they do not, before or after', async () => {
    const { arrivals, from } = watch(async () => PLACES)
    await settled()
    from('192.168.10.1')
    expect(from('192.168.10.31')).toEqual({ via: 'lan', sharedBy: null })
    from('192.168.10.1')
    expect(arrivals.homeThroughGateway()).toBe(false)
  })

  it('places nobody near before the first reading, and never waits for it', async () => {
    const read = vi.fn(async () => PLACES)
    const { arrivals, from } = watch(read)
    expect(read).toHaveBeenCalledTimes(1)
    expect(from('192.168.10.31')).toEqual({ via: null, sharedBy: null })
    expect(arrivals.homeThroughGateway()).toBeUndefined()
    await settled()
    expect(from('192.168.10.31').via).toBe('lan')
  })

  it('reads again by itself, without a request', async () => {
    vi.useFakeTimers()
    const read = vi.fn(async () => PLACES)
    watch(read)
    await vi.advanceTimersByTimeAsync(120_000)
    expect(read.mock.calls.length).toBeGreaterThanOrEqual(3)
  })

  it('logs a reading that fails once, not every time', async () => {
    vi.useFakeTimers()
    const { logger } = watch(() => Promise.reject(new Error('no routes')))
    await vi.advanceTimersByTimeAsync(120_000)
    expect(logger.warn).toHaveBeenCalledTimes(1)
  })
})
