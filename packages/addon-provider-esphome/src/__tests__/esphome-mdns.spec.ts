import { describe, expect, it } from 'vitest'
import {
  MdnsResolveError,
  buildAQuery,
  isMdnsHostname,
  parseAAnswer,
  resolveMdnsHost,
  type MdnsSocket,
} from '../esphome-mdns.js'

class FakeSocket implements MdnsSocket {
  readonly sent: { msg: Buffer; port: number; address: string }[] = []
  closed = 0
  sendError: Error | null = null
  private messageHandler: (msg: Buffer) => void = () => {}
  private errorHandler: (err: Error) => void = () => {}
  onMessage(handler: (msg: Buffer) => void): void {
    this.messageHandler = handler
  }
  onError(handler: (err: Error) => void): void {
    this.errorHandler = handler
  }
  send(msg: Buffer, port: number, address: string, cb: (err: Error | null) => void): void {
    this.sent.push({ msg, port, address })
    cb(this.sendError)
  }
  close(): void {
    this.closed += 1
  }
  deliver(msg: Buffer): void {
    this.messageHandler(msg)
  }
  fail(err: Error): void {
    this.errorHandler(err)
  }
}

/** One answer record; the owner name is compressed to the question at offset 12. */
function record(type: number, rdata: readonly number[], rdLength = rdata.length): Buffer {
  const head = Buffer.alloc(10)
  head.writeUInt16BE(type, 0)
  head.writeUInt16BE(1, 2)
  head.writeUInt32BE(120, 4)
  head.writeUInt16BE(rdLength, 8)
  return Buffer.concat([Buffer.from([0xc0, 0x0c]), head, Buffer.from(rdata)])
}

function response(hostname: string, ...records: readonly Buffer[]): Buffer {
  const query = buildAQuery(hostname)
  const header = Buffer.from(query.subarray(0, 12))
  header.writeUInt16BE(0x8400, 2)
  header.writeUInt16BE(records.length, 6)
  return Buffer.concat([header, query.subarray(12), ...records])
}

const A_RECORD = (ip: readonly number[]): Buffer => record(1, ip)

describe('isMdnsHostname', () => {
  it('matches .local names only', () => {
    expect(isMdnsHostname('board-a.local')).toBe(true)
    expect(isMdnsHostname('Board-A.LOCAL.')).toBe(true)
    expect(isMdnsHostname('192.0.2.1')).toBe(false)
    expect(isMdnsHostname('board.example.com')).toBe(false)
  })
})

describe('buildAQuery', () => {
  it('refuses a label over 63 bytes and a name over 255 bytes', () => {
    expect(() => buildAQuery(`${'a'.repeat(64)}.local`)).toThrow(MdnsResolveError)
    const longName = `${Array.from({ length: 5 }, () => 'a'.repeat(60)).join('.')}.local`
    expect(() => buildAQuery(longName)).toThrow(MdnsResolveError)
  })

  it('reaches the caller as a rejection naming the host', async () => {
    const host = `${'a'.repeat(64)}.local`
    await expect(resolveMdnsHost(host, { createSocket: () => new FakeSocket() })).rejects.toThrow(
      MdnsResolveError,
    )
  })
})

describe('parseAAnswer', () => {
  it('reads the address of a matching A record', () => {
    const msg = response('board-a.local', A_RECORD([192, 0, 2, 44]))
    expect(parseAAnswer(msg, 'board-a.local')).toBe('192.0.2.44')
  })

  it('skips a non-A answer and reads the A record after it', () => {
    const aaaa = record(
      28,
      Array.from({ length: 16 }, () => 1),
    )
    const msg = response('board-a.local', aaaa, A_RECORD([192, 0, 2, 45]))
    expect(parseAAnswer(msg, 'board-a.local')).toBe('192.0.2.45')
    expect(parseAAnswer(response('board-a.local', aaaa), 'board-a.local')).toBeNull()
  })

  it('rejects a truncated A record', () => {
    const full = response('board-a.local', A_RECORD([192, 0, 2, 44]))
    expect(parseAAnswer(full.subarray(0, full.length - 2), 'board-a.local')).toBeNull()
  })

  it('rejects an A record whose length is not 4', () => {
    const msg = response('board-a.local', record(1, [192, 0, 2, 44, 1], 5))
    expect(parseAAnswer(msg, 'board-a.local')).toBeNull()
  })

  it('survives a compression-pointer loop', () => {
    const query = buildAQuery('board-a.local')
    const header = Buffer.from(query.subarray(0, 12))
    header.writeUInt16BE(1, 6)
    const loop = Buffer.concat([header, query.subarray(12), Buffer.from([0xc0, 0x1c, 0, 1])])
    expect(parseAAnswer(loop, 'board-a.local')).toBeNull()
  })

  it('survives a garbage packet', () => {
    expect(parseAAnswer(Buffer.from([1, 2, 3]), 'board-a.local')).toBeNull()
    expect(parseAAnswer(Buffer.alloc(64, 0xff), 'board-a.local')).toBeNull()
  })
})

describe('resolveMdnsHost', () => {
  const one = (socket: FakeSocket) => ({
    createSocket: () => socket,
    localAddresses: () => ['192.0.2.1'],
  })

  it('sends an A query to the mDNS group and returns the answered address', async () => {
    const socket = new FakeSocket()
    const pending = resolveMdnsHost('board-a.local', one(socket))
    expect(socket.sent).toHaveLength(1)
    expect(socket.sent[0]?.address).toBe('224.0.0.251')
    expect(socket.sent[0]?.port).toBe(5353)
    socket.deliver(response('other.local', A_RECORD([192, 0, 2, 99])))
    socket.deliver(response('board-a.local', A_RECORD([192, 0, 2, 44])))
    await expect(pending).resolves.toBe('192.0.2.44')
    expect(socket.closed).toBe(1)
  })

  it('asks on every interface, the first valid answer wins, every socket closes once', async () => {
    const sockets = new Map<string | undefined, FakeSocket>()
    const pending = resolveMdnsHost('board-a.local', {
      localAddresses: () => ['192.0.2.1', '198.51.100.1'],
      createSocket: (local) => {
        const socket = new FakeSocket()
        sockets.set(local, socket)
        return socket
      },
    })
    expect([...sockets.keys()]).toEqual(['192.0.2.1', '198.51.100.1'])
    for (const socket of sockets.values()) expect(socket.sent).toHaveLength(1)
    sockets.get('198.51.100.1')?.deliver(response('board-a.local', A_RECORD([198, 51, 100, 7])))
    await expect(pending).resolves.toBe('198.51.100.7')
    for (const socket of sockets.values()) expect(socket.closed).toBe(1)
  })

  it('rejects with the hostname on timeout and closes the socket once', async () => {
    const socket = new FakeSocket()
    const pending = resolveMdnsHost('board-a.local', { ...one(socket), timeoutMs: 20 })
    await expect(pending).rejects.toThrow("'board-a.local'")
    expect(socket.closed).toBe(1)
  })

  it('rejects on a send error and closes the socket once', async () => {
    const socket = new FakeSocket()
    socket.sendError = new Error('network unreachable')
    await expect(resolveMdnsHost('board-a.local', one(socket))).rejects.toThrow(
      /board-a\.local.*network unreachable/,
    )
    expect(socket.closed).toBe(1)
  })

  it('rejects on a socket error and closes the socket once', async () => {
    const socket = new FakeSocket()
    const pending = resolveMdnsHost('board-a.local', one(socket))
    socket.fail(new Error('bind failed'))
    await expect(pending).rejects.toThrow(/board-a\.local.*bind failed/)
    expect(socket.closed).toBe(1)
  })

  it('keeps going while another interface can still answer', async () => {
    const sockets: FakeSocket[] = []
    const pending = resolveMdnsHost('board-a.local', {
      localAddresses: () => ['192.0.2.1', '198.51.100.1'],
      createSocket: () => {
        const socket = new FakeSocket()
        sockets.push(socket)
        return socket
      },
    })
    sockets[0]?.fail(new Error('down'))
    sockets[1]?.deliver(response('board-a.local', A_RECORD([198, 51, 100, 8])))
    await expect(pending).resolves.toBe('198.51.100.8')
  })

  it('ignores a late message after success and closes once', async () => {
    const socket = new FakeSocket()
    const pending = resolveMdnsHost('board-a.local', one(socket))
    socket.deliver(response('board-a.local', A_RECORD([192, 0, 2, 44])))
    await expect(pending).resolves.toBe('192.0.2.44')
    socket.deliver(response('board-a.local', A_RECORD([192, 0, 2, 55])))
    socket.fail(new Error('late'))
    expect(socket.closed).toBe(1)
  })
})
