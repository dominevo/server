/**
 * What of a description and of a connectivity check counts (planning#1707).
 *
 * Disarm: any hash of the list -> "a weaker hash"; no `hasIntegrity` -> "is not answered"; no
 * `userHistory` -> "the name before an ICE restart".
 */
import { createHmac } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { isCertificateOf } from '../fingerprint.js'
import { guardPeer } from '../guard-peer.js'
import type { DtlsTransport, IceProtocol } from '../werift-structures.js'
import { hexOf, transportOf } from './fixtures/handshakes.js'

describe('the certificate of a description', () => {
  const certificate = Buffer.from('a certificate')
  const line = (algorithm: string, hash: string, of = certificate) => ({
    algorithm,
    value: hexOf(of, hash),
  })
  const other = Buffer.from('another')

  it.each([
    ['one line', [line('sha-256', 'sha256')], true],
    [
      'upper and lower case',
      [{ algorithm: 'SHA-256', value: hexOf(certificate).toLowerCase() }],
      true,
    ],
    [
      'one of two certificates',
      [line('sha-256', 'sha256', other), line('sha-256', 'sha256')],
      true,
    ],
    ['only a longer hash', [line('sha-512', 'sha512')], true],
    ['only an old hash', [line('sha-1', 'sha1')], true],
    [
      'a weaker hash that is right',
      [line('sha-1', 'sha1'), line('sha-256', 'sha256', other)],
      false,
    ],
    ['a hash that nobody knows', [{ algorithm: 'md2', value: '00' }], false],
    ['another certificate', [line('sha-256', 'sha256', other)], false],
    ['no line', [], false],
  ])('%s', (_what, lines, expected) => {
    expect(isCertificateOf(certificate, lines)).toBe(expected)
  })
})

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
    const base = transportOf('client', [])
    const { connection } = base.iceTransport
    const made: DtlsTransport = {
      ...base,
      iceTransport: { connection: { ...connection, userHistory: { old: 'before' } } },
    }
    const factory = { createTransport: (): unknown => made }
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
    made.iceTransport.connection.ensureProtocol(protocol)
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
