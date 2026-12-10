import { describe, expect, it } from 'vitest'
import {
  MdnsResolveError,
  buildAQuery,
  isMdnsHostname,
  resolveMdnsHost,
  type MdnsSocket,
} from '../esphome-mdns.js'

class FakeSocket implements MdnsSocket {
  readonly sent: { msg: Buffer; port: number; address: string }[] = []
  closed = 0
  private messageHandler: (msg: Buffer) => void = () => {}
  onMessage(handler: (msg: Buffer) => void): void {
    this.messageHandler = handler
  }
  onError(): void {}
  send(msg: Buffer, port: number, address: string, cb: (err: Error | null) => void): void {
    this.sent.push({ msg, port, address })
    cb(null)
  }
  close(): void {
    this.closed += 1
  }
  deliver(msg: Buffer): void {
    this.messageHandler(msg)
  }
}

/** An mDNS response with one A answer whose owner name is compressed to the question. */
function aResponse(hostname: string, ip: readonly number[]): Buffer {
  const query = buildAQuery(hostname)
  const header = Buffer.from(query.subarray(0, 12))
  header.writeUInt16BE(0x8400, 2)
  header.writeUInt16BE(1, 6)
  const answer = Buffer.alloc(16)
  answer.writeUInt16BE(0xc00c, 0)
  answer.writeUInt16BE(1, 2)
  answer.writeUInt16BE(1, 4)
  answer.writeUInt32BE(120, 6)
  answer.writeUInt16BE(4, 10)
  Buffer.from(ip).copy(answer, 12)
  return Buffer.concat([header, query.subarray(12), answer])
}

describe('isMdnsHostname', () => {
  it('matches .local names only', () => {
    expect(isMdnsHostname('board-a.local')).toBe(true)
    expect(isMdnsHostname('Board-A.LOCAL.')).toBe(true)
    expect(isMdnsHostname('192.0.2.1')).toBe(false)
    expect(isMdnsHostname('board.example.com')).toBe(false)
  })
})

describe('resolveMdnsHost', () => {
  it('sends an A query to the mDNS group and returns the answered address', async () => {
    const socket = new FakeSocket()
    const pending = resolveMdnsHost('board-a.local', {
      createSocket: () => socket,
    })
    expect(socket.sent).toHaveLength(1)
    expect(socket.sent[0]?.address).toBe('224.0.0.251')
    expect(socket.sent[0]?.port).toBe(5353)
    socket.deliver(aResponse('other.local', [192, 0, 2, 99]))
    socket.deliver(aResponse('board-a.local', [192, 0, 2, 44]))
    await expect(pending).resolves.toBe('192.0.2.44')
    expect(socket.closed).toBe(1)
  })

  it('rejects with the hostname when nothing answers within the bound', async () => {
    const socket = new FakeSocket()
    const pending = resolveMdnsHost('board-a.local', {
      createSocket: () => socket,
      timeoutMs: 20,
    })
    await expect(pending).rejects.toBeInstanceOf(MdnsResolveError)
    await expect(pending).rejects.toThrow("'board-a.local'")
    expect(socket.closed).toBe(1)
  })
})
