import { randomBytes } from 'node:crypto'
import type { NetReadRange } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { offerRead } from '../reach/read-offers.js'
import type { ShareConnection } from '../reach/share-backend.js'
import { silentLogger } from './hub-fixture.js'
import { memoryShare } from './memory-share-backend.js'
import { nodeStreamsPair } from './node-streams-fixture.js'
import { type LoopbackPeerBytes, loopbackPeerBytes } from './peer-bytes-fixture.js'

const HUGE = randomBytes(24_000_000)
const conn: ShareConnection = {
  protocol: 'sftp',
  target: { address: 'box', port: 22, pinnedSha256: 'x' },
  signIn: { username: 'u', password: 'p' },
}

describe('a file read, offered by the node', () => {
  let bytes: LoopbackPeerBytes
  beforeEach(async () => {
    bytes = await loopbackPeerBytes()
  })
  afterEach(() => bytes.close())

  /** Offer `/f` over one transport and open it as the hub does. */
  const open = async (
    share: ReturnType<typeof memoryShare>,
    transport: 'ticket' | 'node-stream',
    range: NetReadRange | null,
    beforeOpen: () => void = () => undefined,
  ) => {
    const pair = nodeStreamsPair('node-02')
    const offer = await offerRead(
      {
        logger: silentLogger(),
        nodeId: 'node-02',
        nodeStreams: pair.node,
        peerBytes: bytes.peerBytes,
        backend: share.backend,
      },
      { hostId: 'h', conn, path: '/f', range, onlyIfStamp: null, transport },
    )
    if (offer.kind !== 'offered') throw new Error(offer.kind)
    beforeOpen()
    if (offer.source.transport === 'ticket') {
      const body = await bytes.peerBytes.open(offer.source.ticket)
      if (body.kind !== 'body') throw new Error('refused')
      return body.body.stream
    }
    const session = await pair.hub.open(offer.source.offer)
    if (session.kind !== 'session') throw new Error('refused')
    return session.session.stream
  }
  /** The bytes that came, and whether the body ended or was cut. */
  const drain = (stream: NodeJS.ReadableStream) =>
    new Promise<{ readonly text: string; readonly whole: boolean }>((resolve) => {
      let text = ''
      stream.on('data', (chunk: Buffer) => {
        text += chunk.toString('latin1')
      })
      stream.once('end', () => resolve({ text, whole: true }))
      stream.on('error', () => resolve({ text, whole: false }))
      stream.once('close', () => resolve({ text, whole: false }))
      stream.resume()
    })

  it.each([
    'ticket',
    'node-stream',
  ] as const)('%s: a file that grows after the offer is not sent past the length it announced', async (transport) => {
    const share = memoryShare({ '/f': Buffer.from('12345') })
    const stream = await open(share, transport, null, () =>
      share.files.set('/f', Buffer.from('123456789')),
    )
    expect(await drain(stream)).toEqual({ text: '12345', whole: true })
  })

  it.each([
    'ticket',
    'node-stream',
  ] as const)('%s: a file that shrinks after the offer ends in a cut body, never in a short complete one', async (transport) => {
    const share = memoryShare({ '/f': Buffer.from('123456789') })
    // A ticket's response can already break before its first byte: that is cut too.
    const got = await open(share, transport, { start: 2, end: 7 }, () =>
      share.files.set('/f', Buffer.from('1234')),
    ).then(drain, () => ({ whole: false }))
    expect(got.whole).toBe(false)
  })

  it.each([
    'ticket',
    'node-stream',
  ] as const)('%s: a reader that stalls holds the machine to its pace, also inside a range', async (transport) => {
    const share = memoryShare({ '/f': HUGE })
    const stream = await open(share, transport, { start: 1000, end: null })
    await new Promise<void>((resolve) => {
      stream.once('data', () => {
        stream.pause()
        resolve()
      })
      stream.resume()
    })
    await new Promise((resolve) => setTimeout(resolve, 200))
    expect(share.produced.total).toBeLessThan(HUGE.length / 2)
    expect(await drain(stream)).toMatchObject({ whole: true })
    expect(share.produced.total).toBe(HUGE.length - 1000)
    expect(share.reads.closed).toBe(1)
  })
})
