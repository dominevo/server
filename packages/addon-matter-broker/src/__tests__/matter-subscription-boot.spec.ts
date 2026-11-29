import { afterEach, describe, expect, it, vi } from 'vitest'
import type { IScopedLogger } from '@dominevo/types'
import {
  MatterSubscriptionSupervisor,
  SUBSCRIPTION_BACKOFF_INITIAL_MS,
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

function bootPeer(initiallyOnline: boolean) {
  const online = initiallyOnline
  const counts = { subscribe: 0, connect: 0 }
  const peer: MatterSubscribablePeer = {
    nodeId: '9',
    online: () => online,
    subscribe: async () => {
      counts.subscribe += 1
      return { close: async () => undefined }
    },
    connect: async () => {
      counts.connect += 1
      return true
    },
    onOnline: () => () => undefined,
    onOffline: () => () => undefined,
  }
  return { peer, counts }
}

describe('first contact after boot', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('is not resolved before the first attempt, and resolved once it ended', async () => {
    const fake = bootPeer(true)
    const supervisor = new MatterSubscriptionSupervisor({
      brokerId: 'b',
      logger: silentLogger(),
      resolveDeviceId: () => null,
      onReport: () => undefined,
    })
    expect(supervisor.firstAttemptResolved('9')).toBe(false)
    await supervisor.sync([fake.peer])
    expect(supervisor.firstAttemptResolved('9')).toBe(true)
    await supervisor.stop()
  })

  it('reports presence when the first attempt ends, online or not', async () => {
    const seen: Array<[string, boolean]> = []
    const supervisor = new MatterSubscriptionSupervisor({
      brokerId: 'b',
      logger: silentLogger(),
      resolveDeviceId: () => null,
      onReport: () => undefined,
      onPresence: (nodeId, online) => seen.push([nodeId, online]),
    })
    const fake = bootPeer(false)
    await supervisor.sync([fake.peer])
    expect(seen).toEqual([['9', false]])
    await supervisor.stop()
  })

  it('the first reconnect of an unreachable node does not wait the 15 s backoff', async () => {
    vi.useFakeTimers()
    const fake = bootPeer(false)
    const supervisor = new MatterSubscriptionSupervisor({
      brokerId: 'b',
      logger: silentLogger(),
      resolveDeviceId: () => null,
      onReport: () => undefined,
    })
    await supervisor.sync([fake.peer])
    await vi.advanceTimersByTimeAsync(1)
    expect(fake.counts.connect).toBe(1)
    // Only the FIRST retry is immediate: the next one is back on the 15 s schedule.
    await vi.advanceTimersByTimeAsync(SUBSCRIPTION_BACKOFF_INITIAL_MS - 2)
    expect(fake.counts.connect).toBe(1)
    await vi.advanceTimersByTimeAsync(2)
    expect(fake.counts.connect).toBe(2)
    await supervisor.stop()
  })
})
