/**
 * Who is heard on the sockets of a connection (planning#1368).
 *
 * Disarm: `hasIntegrity` always true -> "another password", "not signed"; no `isHomeOrMesh` -> "from the
 * internet"; no `known` for other data -> "anything else".
 */
import { createHmac } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { ClientSources } from '../client-sources.js'
import { CLIENT_SOURCES_MAX } from '../limits.js'

const PASSWORD = 'the password of the answer'
const NAME = 'hub:page'
const HOME = ['192.168.1.20', 50_000] as const
const REQUEST = 0x0001
const INDICATION = 0x0011
const RESPONSE = 0x0101

function attribute(type: number, value: Buffer): Buffer {
  const head = Buffer.alloc(4)
  head.writeUInt16BE(type, 0)
  head.writeUInt16BE(value.length, 2)
  return Buffer.concat([head, value, Buffer.alloc((4 - (value.length % 4)) % 4)])
}

function question(name: string, password: string | null, type = REQUEST): Buffer {
  const body = attribute(0x0006, Buffer.from(name))
  const head = Buffer.alloc(20)
  head.writeUInt16BE(type, 0)
  head.writeUInt16BE(body.length + (password === null ? 0 : 24), 2)
  head.writeUInt32BE(0x2112a442, 4)
  const message = Buffer.concat([head, body])
  if (password === null) return message
  const signature = createHmac('sha1', password).update(message).digest()
  return Buffer.concat([message, attribute(0x0008, signature)])
}

function sources(): { readonly of: ClientSources; heard: number } {
  const rig = {
    heard: 0,
    of: new ClientSources({
      localUfrag: 'hub',
      localPassword: PASSWORD,
      remoteUfrag: 'page',
      heard: () => {
        rig.heard += 1
      },
    }),
  }
  return rig
}

describe('who is heard', () => {
  it('a question that is signed with the password of the answer, and then its place', () => {
    const rig = sources()
    const other = Buffer.from([22, 254, 253, 0])
    expect(rig.of.admits(other, HOME)).toBe(false)
    expect(rig.of.admits(question(NAME, PASSWORD), HOME)).toBe(true)
    expect(rig.heard).toBe(1)
    expect(rig.of.admits(other, HOME)).toBe(true)
    expect(rig.of.admits(question(NAME, null, RESPONSE), HOME)).toBe(true)
    expect(rig.of.admits(other, [HOME[0], HOME[1] + 1])).toBe(false)
  })

  it.each([
    ['another password', question(NAME, 'another'), HOME],
    ['not signed', question(NAME, null), HOME],
    ['another connection', question('hub:other', PASSWORD), HOME],
    ['from the internet', question(NAME, PASSWORD), ['203.0.113.7', 50_000] as const],
    ['no question', question(NAME, PASSWORD, INDICATION), HOME],
    ['an answer to nothing', question(NAME, PASSWORD, RESPONSE), HOME],
    ['cut short', question(NAME, PASSWORD).subarray(0, 40), HOME],
    ['nothing at all', Buffer.alloc(0), HOME],
    ['anything else', Buffer.alloc(60, 0xff), HOME],
  ])('not %s', (_what, data, from) => {
    const rig = sources()
    expect(rig.of.admits(data, from)).toBe(false)
    expect(rig.heard).toBe(0)
  })

  it('from a few places only, and the known ones stay', () => {
    const rig = sources()
    const signed = question(NAME, PASSWORD)
    for (let i = 0; i < CLIENT_SOURCES_MAX; i += 1) {
      expect(rig.of.admits(signed, [HOME[0], 1000 + i])).toBe(true)
    }
    expect(rig.of.admits(signed, [HOME[0], 9_999])).toBe(false)
    expect(rig.of.admits(signed, [HOME[0], 1000])).toBe(true)
  })
})
