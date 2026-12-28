/**
 * When a handshake may end (planning#1368, planning#1707). Whole real ones are in
 * `live-view-peer.spec.ts` and `channel-door.spec.ts`; here is what a real peer does not do on demand:
 * datagrams that are lost, repeated or out of order, and messages that belong to no one handshake.
 *
 * Disarm: no comparison of the certificate -> "another certificate"; no `isSignedBy` -> "another key",
 * "another handshake"; no `keep` -> "a second message"; no order in `fromClient` -> "out of order"; no
 * `end` for data -> "nothing is read".
 */
import { beforeAll, describe, expect, it } from 'vitest'
import { gateHandshake } from '../handshake-gate.js'
import type { HandshakeMessage } from '../werift-structures.js'
import {
  certificateMessage,
  type FakeSocket,
  fakeSocket,
  hexOf,
  type Identity,
  identity,
  message,
  serverKey,
  signed,
  transportOf,
} from './fixtures/handshakes.js'

const HELLO = message(1, Buffer.from('hello'))
const KEYS = message(16, Buffer.from('the key of the client'))
const END = message(20, Buffer.from('the end'))
const SERVER_HELLO = message(2, Buffer.from('hello of the server'))
const DONE = message(14, Buffer.alloc(0))

let page: Identity
let other: Identity
beforeAll(async () => {
  page = await identity()
  other = await identity()
})

const rig = (role: 'client' | 'server', socket: FakeSocket) => {
  const refusals: string[] = []
  const lines = [{ algorithm: 'sha-256', value: hexOf(page.certificate) }]
  gateHandshake(transportOf(role, lines), socket, (reason) => refusals.push(reason))
  const give = async (...messages: readonly HandshakeMessage[]): Promise<void> => {
    await socket.onHandleHandshakes(messages).catch(() => {})
  }
  return { socket, refusals, give }
}

describe('the hub is the client of the handshake', () => {
  const asClient = () => rig('client', fakeSocket())
  const flight = (who: Identity, key = who.key, theirs = 2) => [
    SERVER_HELLO,
    certificateMessage(who.certificate),
    serverKey(key, theirs),
    DONE,
  ]

  it('it ends with the certificate of the description and its key', async () => {
    const { socket, refusals, give } = asClient()
    await give(...flight(page))
    expect(socket.given).toEqual([2, 11, 12, 14])
    await give(END)
    expect(socket.given).toEqual([2, 11, 12, 14, 20])
    expect(refusals).toEqual([])
  })

  it.each([
    ['another certificate', 'another certificate', () => flight(other)],
    ['another key', 'no proof of the key', () => flight(page, other.key)],
    ['the signature of another handshake', 'no proof of the key', () => flight(page, page.key, 9)],
    [
      'a signature that is cut short',
      'no proof of the key',
      () => flight(page).with(2, message(12, serverKey(page.key).fragment.subarray(0, -5))),
    ],
  ])('it does not end with %s', async (_what, reason, messages) => {
    const { socket, refusals, give } = asClient()
    await give(...messages())
    await give(END)
    await give(END)
    expect(refusals).toEqual([reason])
    expect(socket.given).not.toContain(20)
  })

  it('a second message of a type is not part of it, and a repeated end of the list is', async () => {
    const { socket, give } = asClient()
    await give(...flight(page))
    await give(...flight(other))
    expect(socket.given).toEqual([2, 11, 12, 14, 14])
  })

  it('nothing is read before the end, and no message changes it after', async () => {
    const { socket, give } = asClient()
    await give(...flight(page))
    socket.onData.execute(Buffer.from('early'))
    await give(END)
    socket.onData.execute(Buffer.from('late'))
    expect(socket.read).toEqual(['late'])
    await give(...flight(other), END)
    expect(socket.given).toEqual([2, 11, 12, 14, 20])
  })
})

describe('the hub is the server of the handshake', () => {
  const asServer = () => rig('server', fakeSocket([HELLO, SERVER_HELLO]))
  const flight = (who: Identity, key = who.key) => {
    const certificate = certificateMessage(who.certificate)
    const all = [HELLO, SERVER_HELLO, certificate, KEYS].map((part) => part.serialize())
    return { certificate, keys: KEYS, verify: message(15, signed(key, all)) }
  }

  it('it asks for a certificate, and ends with the one of the description and its key', async () => {
    const { socket, refusals, give } = asServer()
    const { certificate, keys, verify } = flight(page)
    expect(socket.options.certificateRequest).toBe(true)
    await give(HELLO)
    await give(certificate)
    await give(keys)
    await give(verify)
    await give(END)
    expect(socket.given).toEqual([1, 11, 16, 15, 20])
    expect(refusals).toEqual([])
  })

  it('out of order, all in one, or repeated: the stack has each once, and in order', async () => {
    const { certificate, keys, verify } = flight(page)
    const mixed = asServer()
    await mixed.give(verify)
    await mixed.give(keys)
    expect(mixed.socket.given).toEqual([])
    await mixed.give(certificate)
    await mixed.give(certificate, keys)
    await mixed.give(END)
    expect(mixed.socket.given).toEqual([11, 16, 15, 20])
    const one = asServer()
    // As the stack sorts the messages of one datagram.
    await one.give(certificate, verify, keys)
    await one.give(END)
    expect(one.socket.given).toEqual([11, 16, 15, 20])
  })

  it('a part of the proof is lost: the end waits for the client to send it again', async () => {
    const { socket, refusals, give } = asServer()
    const { certificate, keys, verify } = flight(page)
    await give(certificate, keys)
    await give(END)
    expect(socket.given).toEqual([11, 16])
    await give(certificate, keys, verify)
    await give(END)
    expect(socket.given).toEqual([11, 16, 15, 20])
    expect(refusals).toEqual([])
  })

  it('a client that never sends its proof is refused', async () => {
    const { socket, refusals, give } = asServer()
    const { keys } = flight(page)
    for (let i = 0; i < 8; i += 1) await give(keys, END)
    expect(refusals).toEqual(['no proof of the key'])
    expect(socket.given).not.toContain(20)
  })

  it.each([
    ['another certificate', 'another certificate', () => flight(other)],
    ['another key', 'no proof of the key', () => flight(page, other.key)],
    [
      'no certificate',
      'no certificate',
      () => ({ ...flight(page), certificate: message(11, Buffer.alloc(3)) }),
    ],
  ])('it does not end with %s', async (_what, reason, made) => {
    const { socket, refusals, give } = asServer()
    const { certificate, keys, verify } = made()
    await give(certificate, keys, verify)
    await give(END)
    expect(refusals).toEqual([reason])
    expect(socket.given).not.toContain(20)
  })

  it('our last answer was lost: the same end is answered again, and nothing else is', async () => {
    const { socket, give } = asServer()
    const { certificate, keys, verify } = flight(page)
    await give(certificate, keys, verify)
    await give(END)
    await give(HELLO, certificate, END)
    await give(message(20, Buffer.from('another end')))
    expect(socket.given).toEqual([11, 16, 15, 20, 20])
  })
})
