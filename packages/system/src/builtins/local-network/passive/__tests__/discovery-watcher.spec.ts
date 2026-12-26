import type { DiscoveryObservation, IScopedLogger, LogExtras } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  DiscoveryWatcher,
  FLUSH_INTERVAL_MS,
  type PassiveListenIo,
  type PassivePacket,
  SWEEP_INTERVAL_MS,
} from '../discovery-watcher.js'
import { parseSsdpPacket } from '../passive-packets.js'

class QuietLogger implements IScopedLogger {
  warn = vi.fn<(message: string, extras?: LogExtras) => void>()
  info(): void {}
  debug(): void {}
  error(): void {}
  child(): IScopedLogger {
    return this
  }
  withTags(): IScopedLogger {
    return this
  }
}

function notify(from: string, nt: string): PassivePacket {
  const data = Buffer.from(
    `NOTIFY * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nNT: ${nt}\r\nNTS: ssdp:alive\r\nUSN: uuid:1\r\n\r\n`,
  )
  return { protocol: 'ssdp', data, from }
}

/** One mDNS answer carrying the given records of a cast receiver. */
function castAnswer(records: {
  readonly service?: boolean
  readonly address?: string
  readonly addressTtl?: number
  readonly otherHosts?: number
}): PassivePacket {
  const name = (n: string): Buffer =>
    Buffer.concat([
      ...n.split('.').map((l) => Buffer.concat([Buffer.from([l.length]), Buffer.from(l)])),
      Buffer.from([0]),
    ])
  const rr = (owner: string, type: number, data: Buffer, ttl = 120): Buffer => {
    const head = Buffer.alloc(10)
    head.writeUInt16BE(type, 0)
    head.writeUInt16BE(1, 2)
    head.writeUInt32BE(ttl, 4)
    head.writeUInt16BE(data.length, 8)
    return Buffer.concat([name(owner), head, data])
  }
  const type = '_googlecast._tcp.local'
  const instance = `tv.${type}`
  const srv = Buffer.alloc(6)
  srv.writeUInt16BE(8009, 4)
  const body = [
    ...(records.service === true
      ? [rr(type, 12, name(instance)), rr(instance, 33, Buffer.concat([srv, name('TV-1.local')]))]
      : []),
    ...(records.address !== undefined
      ? [
          rr(
            'tv-1.local',
            1,
            Buffer.from(records.address.split('.').map(Number)),
            records.addressTtl,
          ),
        ]
      : []),
    ...Array.from({ length: records.otherHosts ?? 0 }, (_, i) =>
      rr(`h${i}.local`, 1, Buffer.from([192, 0, 2, 20])),
    ),
  ]
  const header = Buffer.alloc(12)
  header.writeUInt16BE(body.length, 6)
  return { protocol: 'mdns', data: Buffer.concat([header, ...body]), from: '192.0.2.1' }
}

function setup() {
  let deliver: (packet: PassivePacket) => void = () => {}
  const open = vi.fn(async (onPacket: (p: PassivePacket) => void) => {
    deliver = onPacket
    return { close: vi.fn() }
  })
  const io: PassiveListenIo = { open }
  const report = vi.fn(async (_o: readonly DiscoveryObservation[]) => {})
  const sweep = vi.fn(async () => {})
  const logger = new QuietLogger()
  const watcher = new DiscoveryWatcher({
    io,
    sink: { report, sweep },
    logger,
  })
  return { watcher, logger, open, report, sweep, hear: (p: PassivePacket) => deliver(p) }
}

describe('DiscoveryWatcher', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('the sweep is bounded by the 30-minute schedule', async () => {
    const { watcher, sweep } = setup()
    await watcher.start({ passive: false })
    await vi.advanceTimersByTimeAsync(SWEEP_INTERVAL_MS - 1)
    expect(sweep).toHaveBeenCalledTimes(0)
    await vi.advanceTimersByTimeAsync(1)
    expect(sweep).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(SWEEP_INTERVAL_MS * 2)
    expect(sweep).toHaveBeenCalledTimes(3)
    await watcher.stop()
    await vi.advanceTimersByTimeAsync(SWEEP_INTERVAL_MS * 2)
    expect(sweep).toHaveBeenCalledTimes(3)
  })

  it('never runs two sweeps at once', async () => {
    const { watcher, sweep } = setup()
    let release: () => void = () => {}
    sweep.mockImplementation(() => new Promise<void>((resolve) => (release = resolve)))
    await watcher.start({ passive: false })
    await vi.advanceTimersByTimeAsync(SWEEP_INTERVAL_MS * 2)
    expect(sweep).toHaveBeenCalledTimes(1)
    release()
    await vi.advanceTimersByTimeAsync(SWEEP_INTERVAL_MS)
    expect(sweep).toHaveBeenCalledTimes(2)
  })

  it('passive off opens no listener and reports nothing', async () => {
    const { watcher, open, report } = setup()
    await watcher.start({ passive: false })
    expect(open).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(FLUSH_INTERVAL_MS * 3)
    expect(report).not.toHaveBeenCalled()
  })

  it('batches what it hears and reports a repeated sighting once', async () => {
    const { watcher, report, hear } = setup()
    await watcher.start({ passive: true })
    hear(notify('192.0.2.7', 'urn:schemas-upnp-org:device:MediaRenderer:1'))
    hear(notify('192.0.2.7', 'urn:schemas-upnp-org:device:MediaRenderer:1'))
    hear(notify('192.0.2.8', 'urn:schemas-upnp-org:device:MediaRenderer:1'))
    await vi.advanceTimersByTimeAsync(FLUSH_INTERVAL_MS)
    expect(report).toHaveBeenCalledTimes(1)
    expect(report.mock.calls[0]?.[0].map((o) => o.host)).toEqual(['192.0.2.7', '192.0.2.8'])

    hear(notify('192.0.2.7', 'urn:schemas-upnp-org:device:MediaRenderer:1'))
    await vi.advanceTimersByTimeAsync(FLUSH_INTERVAL_MS)
    expect(report).toHaveBeenCalledTimes(1)
  })

  it('two devices on one host, and one that moved to another port, are each a sighting', async () => {
    const { watcher, report, hear } = setup()
    const alive = (usn: string, location: string): PassivePacket => ({
      protocol: 'ssdp',
      from: '192.0.2.7',
      data: Buffer.from(
        `NOTIFY * HTTP/1.1\r\nNT: urn:schemas-upnp-org:device:MediaRenderer:1\r\nNTS: ssdp:alive\r\nUSN: ${usn}\r\nLOCATION: ${location}\r\n\r\n`,
      ),
    })
    await watcher.start({ passive: true })
    hear(alive('uuid:a::x', 'http://192.0.2.7:9000/a.xml'))
    hear(alive('uuid:b::x', 'http://192.0.2.7:9000/b.xml'))
    hear(alive('uuid:a::x', 'http://192.0.2.7:9100/a.xml'))
    hear(alive('uuid:a::x', 'http://192.0.2.7:9100/a.xml'))
    await vi.advanceTimersByTimeAsync(FLUSH_INTERVAL_MS)
    const heard = report.mock.calls[0]?.[0] ?? []
    expect(heard.map((o) => (o.kind === 'ssdp' ? o.headers['location'] : ''))).toEqual([
      'http://192.0.2.7:9000/a.xml',
      'http://192.0.2.7:9000/b.xml',
      'http://192.0.2.7:9100/a.xml',
    ])
  })

  it('a renderer that says goodbye is not a sighting', async () => {
    const { watcher, report, hear } = setup()
    await watcher.start({ passive: true })
    hear({
      protocol: 'ssdp',
      from: '192.0.2.7',
      data: Buffer.from(
        'NOTIFY * HTTP/1.1\r\nNT: urn:schemas-upnp-org:device:MediaRenderer:1\r\nNTS: ssdp:byebye\r\nUSN: uuid:a::x\r\n\r\n',
      ),
    })
    await vi.advanceTimersByTimeAsync(FLUSH_INTERVAL_MS)
    expect(report).not.toHaveBeenCalled()
  })

  describe('an mDNS answer without an address record', () => {
    const addresses = (report: ReturnType<typeof setup>['report']) =>
      report.mock.calls.flatMap(([batch]) =>
        batch.map((o) => (o.kind === 'mdns' ? o.address : 'not mdns')),
      )

    it('is not reported, and does not hide a later one that has the address', async () => {
      const { watcher, report, hear } = setup()
      await watcher.start({ passive: true })
      hear(castAnswer({ service: true }))
      await vi.advanceTimersByTimeAsync(FLUSH_INTERVAL_MS)
      expect(report).not.toHaveBeenCalled()
      hear(castAnswer({ service: true }))
      hear(castAnswer({ address: '192.0.2.10' }))
      await vi.advanceTimersByTimeAsync(FLUSH_INTERVAL_MS)
      expect(addresses(report)).toEqual(['192.0.2.10'])
    })

    it.each([
      ['after', [castAnswer({ service: true }), castAnswer({ address: '192.0.2.10' })]],
      ['before', [castAnswer({ address: '192.0.2.10' }), castAnswer({ service: true })]],
    ])('takes the address from another packet heard %s it', async (_order, packets) => {
      const { watcher, report, hear } = setup()
      await watcher.start({ passive: true })
      packets.forEach(hear)
      await vi.advanceTimersByTimeAsync(FLUSH_INTERVAL_MS)
      expect(addresses(report)).toEqual(['192.0.2.10'])
    })

    it.each([
      ['first', [{ service: true }, { service: true, address: '192.0.2.10' }]],
      ['last', [{ service: true, address: '192.0.2.10' }, { service: true }]],
    ])('heard %s next to a complete one: one sighting, with the address', async (_order, heard) => {
      const { watcher, report, hear } = setup()
      await watcher.start({ passive: true })
      heard.forEach((records) => hear(castAnswer(records)))
      await vi.advanceTimersByTimeAsync(FLUSH_INTERVAL_MS)
      expect(addresses(report)).toEqual(['192.0.2.10'])
    })

    it('takes no address from a goodbye (TTL 0)', async () => {
      const { watcher, report, hear } = setup()
      await watcher.start({ passive: true })
      hear(castAnswer({ service: true, address: '192.0.2.10', addressTtl: 0 }))
      await vi.advanceTimersByTimeAsync(FLUSH_INTERVAL_MS)
      expect(report).not.toHaveBeenCalled()
    })

    it('says once per batch that addresses were dropped', async () => {
      const { watcher, logger, hear } = setup()
      await watcher.start({ passive: true })
      hear(castAnswer({ otherHosts: 4_099 }))
      hear(castAnswer({ address: '192.0.2.10' }))
      await vi.advanceTimersByTimeAsync(FLUSH_INTERVAL_MS * 2)
      expect(logger.warn.mock.calls).toEqual([
        [
          'passive discovery: addresses dropped, too many hosts in one batch',
          { meta: { dropped: 4 } },
        ],
      ])
    })

    it('takes no address from an earlier batch: the device may have moved since', async () => {
      const { watcher, report, hear } = setup()
      await watcher.start({ passive: true })
      hear(castAnswer({ address: '192.0.2.10' }))
      await vi.advanceTimersByTimeAsync(FLUSH_INTERVAL_MS)
      hear(castAnswer({ service: true }))
      await vi.advanceTimersByTimeAsync(FLUSH_INTERVAL_MS)
      expect(report).not.toHaveBeenCalled()
    })
  })

  it('a failed hand-over is said, not thrown', async () => {
    const { watcher, report, hear } = setup()
    report.mockRejectedValueOnce(new Error('hub busy'))
    await watcher.start({ passive: true })
    hear(notify('192.0.2.7', 'upnp:rootdevice'))
    await expect(vi.advanceTimersByTimeAsync(FLUSH_INTERVAL_MS)).resolves.not.toThrow()
  })
})

describe('parseSsdpPacket', () => {
  it('ignores a search request and a byebye', () => {
    const search = Buffer.from('M-SEARCH * HTTP/1.1\r\nST: ssdp:all\r\n\r\n')
    expect(parseSsdpPacket(search, '192.0.2.1')).toBeNull()
    const bye = Buffer.from('NOTIFY * HTTP/1.1\r\nNT: upnp:rootdevice\r\nNTS: ssdp:byebye\r\n\r\n')
    expect(parseSsdpPacket(bye, '192.0.2.1')).toBeNull()
  })
})
