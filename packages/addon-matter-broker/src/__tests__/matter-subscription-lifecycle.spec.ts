import { afterEach, describe, expect, it, vi } from 'vitest'
import type { IScopedLogger } from '@dominevo/types'
import {
  MatterSubscriptionSupervisor,
  type MatterSubscribablePeer,
} from '../matter-subscription.js'

function silentLogger(): IScopedLogger {
  const logger: IScopedLogger = {
    debug: () => undefined,
    info: () => undefined,
    warn: () => undefined,
    error: () => undefined,
    child: () => logger,
    withTags: () => logger,
  }
  return logger
}

interface FakePeer {
  readonly peer: MatterSubscribablePeer
  readonly counts: { subscribe: number; closed: number }
}

function fakePeer(nodeId: string, closeDelay: Promise<void> | null = null): FakePeer {
  const counts = { subscribe: 0, closed: 0 }
  const peer: MatterSubscribablePeer = {
    nodeId,
    online: () => true,
    subscribe: async () => {
      counts.subscribe += 1
      return {
        close: async () => {
          counts.closed += 1
          if (closeDelay !== null) await closeDelay
        },
      }
    },
    onOnline: () => () => undefined,
    onOffline: () => () => undefined,
  }
  return { peer, counts }
}

function supervisor(extra: { bootStaggerMs?: number; closeTimeoutMs?: number } = {}) {
  return new MatterSubscriptionSupervisor({
    brokerId: 'b',
    logger: silentLogger(),
    resolveDeviceId: () => null,
    onReport: () => undefined,
    ...extra,
  })
}

describe('the first attempt at boot', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('is immediate for the first peer and staggered for the others', async () => {
    vi.useFakeTimers()
    const a = fakePeer('1')
    const b = fakePeer('2')
    const c = fakePeer('3')
    const sup = supervisor({ bootStaggerMs: 1000 })
    const done = sup.sync([a.peer, b.peer, c.peer])
    await vi.advanceTimersByTimeAsync(0)
    expect([a.counts.subscribe, b.counts.subscribe, c.counts.subscribe]).toEqual([1, 0, 0])
    await vi.advanceTimersByTimeAsync(1000)
    expect([a.counts.subscribe, b.counts.subscribe, c.counts.subscribe]).toEqual([1, 1, 0])
    await vi.advanceTimersByTimeAsync(1000)
    await done
    expect([a.counts.subscribe, b.counts.subscribe, c.counts.subscribe]).toEqual([1, 1, 1])
    await sup.stop()
  })

  it('is single-flight: a second sync during the stagger does not dial the peer again', async () => {
    vi.useFakeTimers()
    const a = fakePeer('1')
    const b = fakePeer('2')
    const sup = supervisor({ bootStaggerMs: 1000 })
    const first = sup.sync([a.peer, b.peer])
    await vi.advanceTimersByTimeAsync(0)
    const second = sup.sync([a.peer, b.peer])
    await vi.advanceTimersByTimeAsync(2000)
    await Promise.all([first, second])
    expect([a.counts.subscribe, b.counts.subscribe]).toEqual([1, 1])
    await sup.stop()
  })
})

describe('shutdown closes every subscription', () => {
  it('sends a close for each, even when one never answers, and stays bounded', async () => {
    vi.useFakeTimers()
    const hung = fakePeer('1', new Promise<void>(() => undefined))
    const ok = fakePeer('2')
    const sup = supervisor({ closeTimeoutMs: 500 })
    await sup.sync([hung.peer, ok.peer])
    const stopped = sup.stop()
    await vi.advanceTimersByTimeAsync(600)
    await stopped
    expect(hung.counts.closed).toBe(1)
    expect(ok.counts.closed).toBe(1)
    vi.useRealTimers()
  })
})

describe('stop() in the middle of the boot stagger', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('releases every waiting boot: sync resolves, nothing is left booting, no late dial', async () => {
    vi.useFakeTimers()
    const a = fakePeer('1')
    const b = fakePeer('2')
    const sup = supervisor({ bootStaggerMs: 1000 })
    const done = sup.sync([a.peer, b.peer])
    await vi.advanceTimersByTimeAsync(0)
    expect(sup.bootingCount()).toBe(1)
    await sup.stop()
    await done
    expect(vi.getTimerCount()).toBe(0)
    expect(sup.bootingCount()).toBe(0)
    expect(b.counts.subscribe).toBe(0)
  })

  it('sync does not wait for the staggered later peers', async () => {
    vi.useFakeTimers()
    const a = fakePeer('1')
    const b = fakePeer('2')
    const sup = supervisor({ bootStaggerMs: 1000 })
    await sup.sync([a.peer, b.peer])
    expect([a.counts.subscribe, b.counts.subscribe]).toEqual([1, 0])
    await vi.advanceTimersByTimeAsync(1000)
    expect(b.counts.subscribe).toBe(1)
    await sup.stop()
  })

  it('a peer removed while it waits its turn is never dialled', async () => {
    vi.useFakeTimers()
    const a = fakePeer('1')
    const b = fakePeer('2')
    const sup = supervisor({ bootStaggerMs: 1000 })
    await sup.sync([a.peer, b.peer])
    await sup.sync([a.peer])
    await vi.advanceTimersByTimeAsync(5000)
    expect(b.counts.subscribe).toBe(0)
    expect(sup.bootingCount()).toBe(0)
    await sup.stop()
  })

  it('a peer removed and added back while it waits is dialled once', async () => {
    vi.useFakeTimers()
    const a = fakePeer('1')
    const b = fakePeer('2')
    const sup = supervisor({ bootStaggerMs: 1000 })
    await sup.sync([a.peer, b.peer])
    await sup.sync([a.peer])
    await sup.sync([a.peer, b.peer])
    await vi.advanceTimersByTimeAsync(5000)
    expect(b.counts.subscribe).toBe(1)
    await sup.stop()
  })
})
