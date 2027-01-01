/**
 * What of a connectivity check counts, and what an ended handshake says (planning#1707).
 *
 * Disarm: no `hasIntegrity` -> "is not answered"; no `userHistory` -> "the name before an ICE restart";
 * every failure a refusal -> "says nothing about the peer".
 */
import { createHmac } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { guardPeer, type PeerRefusal, refusalOf } from '../guard-peer.js'
import type {
  DtlsTransport,
  HandshakeFailure,
  HandshakeFailureListener,
  IceProtocol,
} from '../werift-structures.js'

interface FakeTransport {
  readonly transport: DtlsTransport
  fail(failure: HandshakeFailure): void
}

function fakeTransport(): FakeTransport {
  const listeners: HandshakeFailureListener[] = []
  return {
    transport: {
      dataReceiver: () => {},
      hasRemoteParameters: true,
      onStateChange: { subscribe: () => {} },
      addEventListener: (_type, listener) => void listeners.push(listener),
      iceTransport: {
        onStateChange: { subscribe: () => {} },
        connection: {
          localUsername: 'hub',
          localPassword: 'password',
          userHistory: { old: 'before' },
          protocols: [],
          ensureProtocol: () => {},
        },
      },
    },
    fail: (failure) => {
      for (const listener of listeners) listener(failure)
    },
  }
}

const attribute = (type: number, value: Buffer): Buffer => {
  const head = Buffer.alloc(4)
  head.writeUInt16BE(type, 0)
  head.writeUInt16BE(value.length, 2)
  return Buffer.concat([head, value, Buffer.alloc((4 - (value.length % 4)) % 4)])
}
function question(name: string, password: string | null): Buffer {
  const body = attribute(0x0006, Buffer.from(name))
  const head = Buffer.from('000100002112a442000102030405060708090a0b', 'hex')
  head.writeUInt16BE(body.length + (password === null ? 0 : 24), 2)
  const unsigned = Buffer.concat([head, body])
  if (password === null) return unsigned
  const signature = createHmac('sha1', password).update(unsigned).digest()
  return Buffer.concat([unsigned, attribute(0x0008, signature)])
}

describe('a connectivity check', () => {
  const ask = (data: Buffer): { readonly answered: number; readonly unsigned: number } => {
    const { transport } = fakeTransport()
    const factory = { createTransport: (): unknown => transport }
    const guard = guardPeer({ secureManager: factory }, () => {})
    factory.createTransport()
    let answered = 0
    const protocol: IceProtocol = {
      onRequestReceived: {
        execute: () => {
          answered += 1
        },
      },
    }
    transport.iceTransport.connection.ensureProtocol(protocol)
    // From anywhere: where it comes from is not a question here.
    protocol.onRequestReceived.execute({}, ['203.0.113.7', 50_000], data)
    return { answered, unsigned: guard.unsigned }
  }

  it.each([
    ['our password', question('hub:page', 'password')],
    ['our password, before we know the other side', question('hub:', 'password')],
    ['the name before an ICE restart', question('old:page', 'before')],
  ])('with %s is answered', (_what, data) => {
    expect(ask(data)).toEqual({ answered: 1, unsigned: 0 })
  })

  it.each([
    ['another password', question('hub:page', 'another')],
    ['no signature', question('hub:page', null)],
    ['the name of nobody', question('toString:page', 'password')],
    ['nothing in it', Buffer.alloc(20)],
  ])('with %s is not answered', (_what, data) => {
    expect(ask(data)).toEqual({ answered: 0, unsigned: 1 })
  })

  it('another stack than the one this is made for connects nobody', () => {
    expect(() => guardPeer({}, () => {})).toThrow(/WebRTC stack/)
    const factory = { createTransport: (): unknown => ({}) }
    guardPeer({ secureManager: factory }, () => {})
    expect(() => factory.createTransport()).toThrow(/WebRTC stack/)
  })
})

describe('a handshake that the stack ended', () => {
  it.each<[string, HandshakeFailure, PeerRefusal]>([
    [
      'for a certificate that is not the description’s',
      { error: { errorDetail: 'fingerprint-failure', sentAlert: null } },
      'another certificate',
    ],
    [
      'for a signature that is not the key’s',
      { error: { errorDetail: 'dtls-failure', sentAlert: 51 } },
      'no proof of the key',
    ],
    [
      'for a message it could not read',
      { error: { errorDetail: 'dtls-failure', sentAlert: 50 } },
      'a handshake that is not valid',
    ],
  ])('%s is a refusal', (_what, failure, reason) => {
    expect(refusalOf(failure)).toBe(reason)
  })

  it.each<[string, HandshakeFailure]>([
    ['because the peer ended it', { error: { errorDetail: 'dtls-failure', sentAlert: null } }],
    ['without a word of why', { error: { errorDetail: 'dtls-failure' } }],
    ['with nothing said', {}],
  ])('%s says nothing about the peer', (_what, failure) => {
    expect(refusalOf(failure)).toBeNull()
  })

  it('reaches the one who guards the connection, once for each', () => {
    const { transport, fail } = fakeTransport()
    const factory = { createTransport: (): unknown => transport }
    const reasons: PeerRefusal[] = []
    guardPeer({ secureManager: factory }, (reason) => reasons.push(reason))
    factory.createTransport()
    fail({ error: { errorDetail: 'dtls-failure', sentAlert: null } })
    fail({ error: { errorDetail: 'fingerprint-failure' } })
    expect(reasons).toEqual(['another certificate'])
  })
})
