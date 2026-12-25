/**
 * Which network HomeKit is announced on (D1243, planning#1548): a blank setting is the interface
 * of the hub's `internal` address, never every network without a log line that says why.
 */
import type { NetworkInterfaceInfo } from 'node:os'
import type { LocalInterface } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  type AnnounceNetwork,
  AnnounceNetworkWatch,
  type HubNetworks,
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

type Kind = LocalInterface['kind']

/** The names `local-network` does not know on their own; everything else here is a LAN name. */
const KINDS: Readonly<Record<string, Kind>> = {
  lo: 'loopback',
  docker0: 'docker',
  'br-1a2b3c': 'docker',
  veth12: 'docker',
  wg0: 'vpn',
  utun4: 'vpn',
  wlan0: 'wifi',
  tailscale0: 'other',
  ztabcdef: 'other',
  br0: 'other',
  bond0: 'other',
  enp3s0: 'other',
  eno1: 'other',
  ens18: 'other',
  'Wi-Fi': 'other',
}

const listed = (host: Record<string, NetworkInterfaceInfo[]>): readonly LocalInterface[] =>
  Object.entries(host).flatMap(([name, infos]) =>
    infos.map((info) => ({
      name,
      family: info.family,
      address: info.address,
      cidr: info.cidr ?? '',
      netmask: info.netmask,
      internal: name === 'lo',
      mac: info.mac,
      kind: KINDS[name] ?? 'lan',
      preferred: false,
      plausible: true,
      plausibleReason: '',
    })),
  )

class Harness {
  host: Record<string, NetworkInterfaceInfo[]> = { eth0: [ipv4(MAIN)] }
  /** What `local-network` answers; an Error is a failed read. */
  internal: string | null | Error = `https://${MAIN}:4443`
  reads = 0
  /** How many of the next publishes reject. */
  failing = 0
  /** Runs while a publish is in progress. */
  during: () => void = () => {}
  readonly published: AnnounceNetwork[] = []
  readonly logger = new RecordingLogger()
  readonly watch: AnnounceNetworkWatch

  constructor(configured = '') {
    this.watch = new AnnounceNetworkWatch({
      configured,
      readNetworks: async () => {
        this.reads += 1
        if (this.internal instanceof Error) throw this.internal
        return { internal: this.internal, interfaces: listed(this.host) }
      },
      interfaces: () => this.host,
      logger: this.logger,
      publishOn: async (network) => {
        this.published.push(network)
        this.during()
        if (this.failing === 0) return
        this.failing -= 1
        throw new Error('not published: Main bridge')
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

  it('announces everywhere once the wait for a failing read is over, and says why', async () => {
    const h = new Harness()
    h.internal = new Error('no provider registered for local-network')
    await started(h)
    await vi.advanceTimersByTimeAsync(NETWORK_HOLD_MAX_MS - NETWORK_HELD_RECHECK_MS)
    expect(h.published).toEqual([])

    await vi.advanceTimersByTimeAsync(NETWORK_HELD_RECHECK_MS)
    const reason = expect.stringMatching(/no provider registered/)
    expect(h.published).toEqual([{ kind: 'every', bind: undefined, reason, answered: false }])
    expect(h.logger.lines.at(-1)).toMatchObject({
      level: 'warn',
      message: expect.stringContaining('EVERY network'),
      meta: { reason },
    })
  })

  it('does not wait for ever on a read that never answers', async () => {
    const published: AnnounceNetwork[] = []
    const watch = new AnnounceNetworkWatch({
      configured: '',
      readNetworks: () => new Promise<HubNetworks>(() => {}),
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
    h.internal = new Error('no provider registered')
    await started(h)
    await vi.advanceTimersByTimeAsync(NETWORK_HOLD_MAX_MS)
    h.internal = `https://${MAIN}:4443`
    await vi.advanceTimersByTimeAsync(NETWORK_FALLBACK_RECHECK_MS + NETWORK_UNSETTLED_RECHECK_MS)

    expect(h.binds()).toEqual([undefined, 'eth0'])
  })

  it('changes nothing on a later read that fails or answers null', async () => {
    const h = await started(new Harness())
    for (const internal of [new Error('timeout'), null]) {
      h.internal = internal
      await vi.advanceTimersByTimeAsync(3 * NETWORK_SETTLED_RECHECK_MS)
    }
    expect(h.binds()).toEqual(['eth0'])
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

/** Hosts where the interface of the internal address is, or may be, not the LAN. */
describe('a blank interface on a hub whose LAN is not certain', () => {
  const at = (...names: string[]): Record<string, NetworkInterfaceInfo[]> =>
    Object.fromEntries(names.map((name, i) => [name, [ipv4(i === 0 ? MAIN : `198.51.100.${i}`)]]))

  it.each([
    ['a bridge beside its port', at('eth1', 'br0'), `https://${MAIN}:4443`, /"br0"/],
    ['the bridge itself', at('br0', 'eth1'), `https://${MAIN}:4443`, /"br0"/],
    ['a bond', at('eth0', 'bond0'), `https://${MAIN}:4443`, /"bond0"/],
    ['a mesh address', at('tailscale0', 'enp3s0'), `https://${MAIN}:4443`, /"tailscale0"/],
    [
      'a mesh address beside a LAN',
      at('tailscale0', 'eth0'),
      `https://${MAIN}:4443`,
      /"tailscale0"/,
    ],
    ['a VPN address', at('wg0', 'eth0'), `https://${MAIN}:4443`, /"wg0"/],
    ['a container address', at('docker0', 'eth0'), `https://${MAIN}:4443`, /"docker0"/],
    ['enp3s0 with no address answered', at('enp3s0'), null, /no internal address/],
    ['eno1', at('eno1'), `https://${MAIN}:4443`, /"eno1"/],
    ['ens18', at('ens18'), `https://${MAIN}:4443`, /"ens18"/],
    ['Wi-Fi', at('Wi-Fi'), `https://${MAIN}:4443`, /"Wi-Fi"/],
    ['an address of no interface', at('eth0'), 'https://203.0.113.5:4443', /203\.0\.113\.5/],
  ])('announces on every network at once, with one INFO line: %s', async (_name, host, internal, reason) => {
    const h = new Harness()
    h.host = host
    h.internal = internal
    await started(h)

    expect(h.published).toEqual([
      { kind: 'every', bind: undefined, reason: expect.stringMatching(reason), answered: true },
    ])
    expect(h.logger.lines).toEqual([
      expect.objectContaining({
        level: 'info',
        message: expect.stringContaining('every network'),
        meta: { reason: expect.stringMatching(reason) },
      }),
    ])
    expect(h.watch.problem).toBeNull()
    expect(h.watch.everyNetworkReason).toMatch(reason)

    await vi.advanceTimersByTimeAsync(3 * NETWORK_FALLBACK_RECHECK_MS)
    expect(h.published).toHaveLength(1)
  })

  it.each([
    ['a mesh', at('eth0', 'tailscale0', 'ztabcdef', 'wg0', 'utun4')],
    ['containers', at('eth0', 'docker0', 'br-1a2b3c', 'veth12', 'lo')],
    ['a second LAN', at('eth0', 'eth1', 'wlan0')],
  ])('still narrows beside %s', async (_name, host) => {
    const h = new Harness()
    h.host = host
    await started(h)
    expect(h.binds()).toEqual(['eth0'])
    expect(h.watch.everyNetworkReason).toBeNull()
  })

  it('goes back to every network when a second read confirms the doubt', async () => {
    const h = await started(new Harness())
    h.host = { ...h.host, br0: [ipv4(SECOND)] }
    await h.watch.check()
    expect(h.binds()).toEqual(['eth0'])
    await vi.advanceTimersByTimeAsync(NETWORK_UNSETTLED_RECHECK_MS)
    expect(h.binds()).toEqual(['eth0', undefined])
  })
})

describe('a publish that failed', () => {
  const ANNOUNCED = 'export-hap: HomeKit is announced on one network (automatic)'

  it('is not announced as done, stays in the status, and is tried again until it works', async () => {
    const h = new Harness()
    h.failing = 2
    await started(h)
    expect(h.watch.problem).toContain('not published: Main bridge')
    expect(h.lines('info')).toEqual([])

    await vi.advanceTimersByTimeAsync(NETWORK_UNSETTLED_RECHECK_MS)
    expect(h.binds()).toEqual(['eth0', 'eth0'])
    expect(h.watch.problem).toContain('not published: Main bridge')

    await vi.advanceTimersByTimeAsync(2 * NETWORK_UNSETTLED_RECHECK_MS)
    expect(h.binds()).toEqual(['eth0', 'eth0', 'eth0'])
    expect(h.watch.problem).toBeNull()
    expect(h.lines('info')).toEqual([ANNOUNCED])

    await vi.advanceTimersByTimeAsync(3 * NETWORK_SETTLED_RECHECK_MS)
    expect(h.published).toHaveLength(3)
  })

  it('is tried less and less often, and not by every network event', async () => {
    const h = new Harness()
    h.failing = Number.POSITIVE_INFINITY
    await started(h)
    for (let i = 0; i < 20; i += 1) await h.watch.check()
    expect(h.published).toHaveLength(1)

    await vi.advanceTimersByTimeAsync(60 * 60_000)
    // 15, 30, 60, 120, 240 s, then one every 5 minutes.
    expect(h.published.length).toBeGreaterThan(12)
    expect(h.published.length).toBeLessThan(18)
  })

  it('is tried again although the address cannot be read meanwhile', async () => {
    const h = new Harness()
    h.failing = 1
    await started(h)
    h.internal = new Error('timeout')
    await vi.advanceTimersByTimeAsync(NETWORK_UNSETTLED_RECHECK_MS)
    expect(h.binds()).toEqual(['eth0', 'eth0'])
  })

  it('is tried again on a chosen interface', async () => {
    const h = new Harness('eth0')
    h.failing = 1
    await started(h)
    expect(h.watch.problem).toContain('not published')
    await vi.advanceTimersByTimeAsync(NETWORK_UNSETTLED_RECHECK_MS)
    expect(h.binds()).toEqual(['eth0', 'eth0'])
    expect(h.watch.problem).toBeNull()
  })

  it('is tried again after a move, and says where it came from once it is there', async () => {
    const h = await started(new Harness())
    h.host = { eth0: [ipv4(MAIN)], eth1: [ipv4(SECOND)] }
    h.internal = `https://${SECOND}:4443`
    h.failing = 1
    await h.watch.check()
    await vi.advanceTimersByTimeAsync(NETWORK_UNSETTLED_RECHECK_MS)
    expect(h.binds()).toEqual(['eth0', 'eth1'])
    expect(h.watch.problem).toContain('"eth1"')

    await vi.advanceTimersByTimeAsync(NETWORK_UNSETTLED_RECHECK_MS)
    expect(h.binds()).toEqual(['eth0', 'eth1', 'eth1'])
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

describe('something reported as not published after the start', () => {
  it('is tried again after 15 s, and not any more once nothing is missing', async () => {
    const h = await started(new Harness())
    h.watch.noteUnpublished(['device:a'])
    h.watch.noteUnpublished([])
    await vi.advanceTimersByTimeAsync(2 * NETWORK_UNSETTLED_RECHECK_MS)
    expect(h.published).toHaveLength(1)

    h.watch.noteUnpublished(['device:a'])
    await vi.advanceTimersByTimeAsync(NETWORK_UNSETTLED_RECHECK_MS)
    expect(h.binds()).toEqual(['eth0', 'eth0'])
  })

  it('is not lost when it is reported while a publish that works is in progress', async () => {
    const h = new Harness()
    h.during = () => h.watch.noteUnpublished(['device:a'])
    await started(h)
    h.during = () => h.watch.noteUnpublished([])
    expect(h.published).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(NETWORK_UNSETTLED_RECHECK_MS)
    expect(h.published).toHaveLength(2)
    await vi.advanceTimersByTimeAsync(NETWORK_SETTLED_RECHECK_MS)
    expect(h.published).toHaveLength(2)
  })

  it('does nothing before the first publish nor after the stop', async () => {
    const h = new Harness()
    h.internal = new Error('not yet')
    await started(h)
    h.watch.noteUnpublished(['device:a'])
    await vi.advanceTimersByTimeAsync(NETWORK_UNSETTLED_RECHECK_MS)
    expect(h.published).toEqual([])
    h.watch.stop()
    h.watch.noteUnpublished(['device:b'])
    await vi.advanceTimersByTimeAsync(NETWORK_SETTLED_RECHECK_MS)
    expect(h.published).toEqual([])
  })
})
