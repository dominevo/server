/**
 * Which network HomeKit is announced on (D1243, planning#1548): a blank setting is the interface
 * of the hub's `internal` address, never every network without a log line that says why.
 */
import type { NetworkInterfaceInfo } from 'node:os'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  type AnnounceNetwork,
  AnnounceNetworkWatch,
  NETWORK_FALLBACK_RECHECK_MS,
  NETWORK_HELD_RECHECK_MS,
  NETWORK_HOLD_MAX_MS,
  NETWORK_READ_TIMEOUT_MS,
  NETWORK_SETTLED_RECHECK_MS,
  NETWORK_UNSETTLED_RECHECK_MS,
} from '../announce-network.js'
import { RecordingLogger } from './hap-pairing-fixture.js'

const MAIN = '192.0.2.10'
const SECOND = '198.51.100.10'

const ipv4 = (address: string): NetworkInterfaceInfo => ({
  address,
  netmask: '255.255.255.0',
  family: 'IPv4',
  mac: '00:00:00:00:00:00',
  internal: false,
  cidr: `${address}/24`,
})

class Harness {
  host: Record<string, NetworkInterfaceInfo[]> = { eth0: [ipv4(MAIN)] }
  /** What `local-network` answers; an Error is a failed read. */
  internal: string | null | Error = `https://${MAIN}:4443`
  reads = 0
  readonly published: AnnounceNetwork[] = []
  readonly logger = new RecordingLogger()
  readonly watch: AnnounceNetworkWatch

  constructor(configured = '') {
    this.watch = new AnnounceNetworkWatch({
      configured,
      readInternal: async () => {
        this.reads += 1
        if (this.internal instanceof Error) throw this.internal
        return this.internal
      },
      interfaces: () => this.host,
      logger: this.logger,
      publishOn: async (network) => {
        this.published.push(network)
      },
    })
  }

  binds(): readonly (string | undefined)[] {
    return this.published.map((n) => n.bind)
  }

  lines(level: string): readonly string[] {
    return this.logger.lines.filter((l) => l.level === level).map((l) => l.message)
  }
}

const watches: AnnounceNetworkWatch[] = []
const started = async (h: Harness): Promise<Harness> => {
  watches.push(h.watch)
  await h.watch.check()
  return h
}

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  for (const watch of watches.splice(0)) watch.stop()
  vi.useRealTimers()
})

describe('a blank interface', () => {
  it('announces on the interface that carries the internal address, and says so', async () => {
    const h = new Harness()
    h.host = { eth1: [ipv4(SECOND)], eth0: [ipv4(MAIN)] }
    await started(h)

    expect(h.binds()).toEqual(['eth0'])
    expect(h.logger.lines).toEqual([
      expect.objectContaining({
        level: 'info',
        message: 'export-hap: HomeKit is announced on one network (automatic)',
        meta: expect.objectContaining({ interfaceName: 'eth0', address: MAIN }),
      }),
    ])
  })

  it('finds the interface of an IPv6 internal address', async () => {
    const h = new Harness()
    h.host = { eth0: [ipv4(MAIN)], eth1: [ipv4('2001:db8::10')] }
    h.internal = 'https://[2001:db8::10]:4443'
    await started(h)

    expect(h.binds()).toEqual(['eth1'])
  })

  it('stays on it, without a republish, when a second network is attached or its address changes', async () => {
    const h = await started(new Harness())
    h.host = { eth0: [ipv4('192.0.2.77')], eth1: [ipv4(SECOND)] }
    h.internal = 'https://192.0.2.77:4443'
    await h.watch.check()
    await vi.advanceTimersByTimeAsync(3 * NETWORK_SETTLED_RECHECK_MS)

    expect(h.binds()).toEqual(['eth0'])
    expect(h.reads).toBeGreaterThan(3)
  })

  it('waits for an address that is not known yet, then publishes on its network', async () => {
    const h = new Harness()
    h.internal = new Error('no provider registered for local-network')
    await started(h)
    expect(h.published).toEqual([])
    expect(h.watch.problem).toMatch(/no provider registered/)
    expect(h.lines('warn')).toHaveLength(1)

    h.internal = `https://${MAIN}:4443`
    await vi.advanceTimersByTimeAsync(NETWORK_HELD_RECHECK_MS)
    expect(h.binds()).toEqual(['eth0'])
    expect(h.watch.problem).toBeNull()
  })

  it.each([
    ['unreadable', new Error('no provider registered for local-network'), /no provider registered/],
    ['null', null, /no internal address/],
  ])('announces everywhere once the wait is over and the address is still %s, and says why', async (_name, internal, reason) => {
    const h = new Harness()
    h.internal = internal
    await started(h)
    await vi.advanceTimersByTimeAsync(NETWORK_HOLD_MAX_MS - NETWORK_HELD_RECHECK_MS)
    expect(h.published).toEqual([])

    await vi.advanceTimersByTimeAsync(NETWORK_HELD_RECHECK_MS)
    expect(h.published).toEqual([
      { kind: 'every', bind: undefined, reason: expect.stringMatching(reason) },
    ])
    expect(h.logger.lines.at(-1)).toMatchObject({
      level: 'warn',
      message: expect.stringContaining('EVERY network'),
      meta: { reason: expect.stringMatching(reason) },
    })
  })

  it('does not wait for ever on a read that never answers', async () => {
    const published: AnnounceNetwork[] = []
    const watch = new AnnounceNetworkWatch({
      configured: '',
      readInternal: () => new Promise<string | null>(() => {}),
      interfaces: () => ({ eth0: [ipv4(MAIN)] }),
      logger: new RecordingLogger(),
      publishOn: async (network) => {
        published.push(network)
      },
    })
    watches.push(watch)
    void watch.check()
    await vi.advanceTimersByTimeAsync(
      NETWORK_HOLD_MAX_MS + 2 * (NETWORK_READ_TIMEOUT_MS + NETWORK_HELD_RECHECK_MS),
    )
    expect(published.map((n) => n.kind)).toEqual(['every'])
  })

  it('moves to the right network when the answer comes after the fallback', async () => {
    const h = new Harness()
    h.internal = null
    await started(h)
    await vi.advanceTimersByTimeAsync(NETWORK_HOLD_MAX_MS)
    h.internal = `https://${MAIN}:4443`
    await vi.advanceTimersByTimeAsync(NETWORK_FALLBACK_RECHECK_MS + NETWORK_UNSETTLED_RECHECK_MS)

    expect(h.binds()).toEqual([undefined, 'eth0'])
  })

  it('announces everywhere at once, with a warning, when no interface carries the address', async () => {
    const h = new Harness()
    h.internal = 'https://203.0.113.5:4443'
    await started(h)

    expect(h.binds()).toEqual([undefined])
    expect(h.logger.lines).toEqual([
      expect.objectContaining({
        level: 'warn',
        meta: { reason: expect.stringContaining('203.0.113.5') },
      }),
    ])
  })

  it('changes nothing on a later read that fails or answers null', async () => {
    const h = await started(new Harness())
    for (const internal of [new Error('timeout'), null]) {
      h.internal = internal
      await vi.advanceTimersByTimeAsync(3 * NETWORK_SETTLED_RECHECK_MS)
    }
    expect(h.binds()).toEqual(['eth0'])
    expect(h.watch.current?.bind).toBe('eth0')
  })

  it('moves only when a second read confirms the new network', async () => {
    const h = await started(new Harness())
    h.host = { eth0: [ipv4(MAIN)], eth1: [ipv4(SECOND)] }

    h.internal = `https://${SECOND}:4443`
    await h.watch.check()
    await h.watch.check()
    h.internal = `https://${MAIN}:4443`
    await vi.advanceTimersByTimeAsync(NETWORK_UNSETTLED_RECHECK_MS)
    expect(h.binds()).toEqual(['eth0'])

    h.internal = `https://${SECOND}:4443`
    await h.watch.check()
    await vi.advanceTimersByTimeAsync(NETWORK_UNSETTLED_RECHECK_MS)
    expect(h.binds()).toEqual(['eth0', 'eth1'])
    expect(h.logger.lines.at(-1)?.meta).toMatchObject({ interfaceName: 'eth1', movedFrom: 'eth0' })
  })
})

describe('an interface the operator chose', () => {
  it('wins over the internal address, which is not even read', async () => {
    const h = new Harness('eth1')
    h.host = { eth0: [ipv4(MAIN)], eth1: [ipv4(SECOND)] }
    await started(h)

    expect(h.published).toEqual([{ kind: 'chosen', bind: 'eth1' }])
    expect(h.reads).toBe(0)
    expect(h.lines('info')).toEqual(['export-hap: HomeKit is announced on one network (chosen)'])
  })

  it.each(['::', SECOND])('takes %s as typed', async (entry) => {
    const h = new Harness(entry)
    h.host = { eth0: [ipv4(MAIN)], eth1: [ipv4(SECOND)] }
    await started(h)
    expect(h.binds()).toEqual([entry])
  })

  it('is reported when this hub does not have it, never replaced, and used when it is back', async () => {
    const h = await started(new Harness('eth7'))
    await vi.advanceTimersByTimeAsync(2 * NETWORK_HOLD_MAX_MS)

    expect(h.published).toEqual([])
    expect(h.watch.problem).toContain('"eth7"')
    expect(h.lines('error')).toEqual([
      'export-hap: the chosen network interface is not on this hub',
    ])

    h.host = { ...h.host, eth7: [ipv4(SECOND)] }
    await vi.advanceTimersByTimeAsync(NETWORK_UNSETTLED_RECHECK_MS)
    expect(h.binds()).toEqual(['eth7'])
    expect(h.watch.problem).toBeNull()
  })

  it('is reported when it goes away while running, without a republish', async () => {
    const h = await started(new Harness('eth0'))
    h.host = {}
    await vi.advanceTimersByTimeAsync(NETWORK_SETTLED_RECHECK_MS)
    expect(h.watch.problem).toContain('"eth0"')
    h.host = { eth0: [ipv4(MAIN)] }
    await vi.advanceTimersByTimeAsync(NETWORK_UNSETTLED_RECHECK_MS)
    expect(h.watch.problem).toBeNull()
    expect(h.binds()).toEqual(['eth0'])
  })
})
