/**
 * Who is at the other end of the live view (planning#1707), on the real WebRTC stack: the client of the
 * description gets pictures and is obeyed, whoever described itself first and however its fingerprint is
 * written; nobody else does.
 *
 * Disarm: no `guardPeer` in `createOffer` / `handleOffer` -> every "never" of that direction; no
 * `certificateRequest` -> "the hub offers: pictures"; no `hasIntegrity` -> "not signed".
 */

import { X509Certificate } from 'node:crypto'
import { createSocket } from 'node:dgram'
import { once } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CipherContext, HashAlgorithm, SignatureAlgorithm } from 'werift'
import {
  type ClientOptions,
  type DtlsConnection,
  LiveClient,
  LiveView,
} from './fixtures/live-rig.js'

const FINGERPRINT = /a=fingerprint:(\S+) (\S+)\r\n/g

let view: LiveView
let clients: LiveClient[]
beforeEach(() => {
  view = new LiveView()
  clients = []
})
afterEach(async () => {
  await Promise.all(clients.map((client) => client.close()))
  await view.session.close()
})

const connect = async (how: 'offers' | 'answers', options: ClientOptions = {}) => {
  const client = new LiveClient(options)
  clients.push(client)
  const channel = how === 'offers' ? await client.offer(view) : undefined
  if (how === 'answers') await client.answer(view)
  return { client, channel }
}
const seesPictures = async (client: LiveClient): Promise<void> => {
  await vi.waitFor(() => expect(client.packets).toBeGreaterThan(3), 5_000)
  expect(view.refusals).toEqual([])
}
/** Somebody else's certificate, and only its fingerprint. */
async function stranger() {
  const made = await CipherContext.createSelfSignedCertificateWithKey({
    hash: HashAlgorithm.sha256_4,
    signature: SignatureAlgorithm.ecdsa_3,
  })
  const { raw, fingerprint256 } = new X509Certificate(made.certPem)
  return { certificate: raw, fingerprint: fingerprint256 }
}
const names = (fingerprint: string) => (sdp: string) =>
  sdp.replace(FINGERPRINT, `a=fingerprint:sha-256 ${fingerprint}\r\n`)

describe('the client of the description', () => {
  it('that offers gets pictures, and its commands are obeyed', async () => {
    const { client, channel } = await connect('offers')
    await seesPictures(client)
    channel?.send('pause')
    await vi.waitFor(() => expect(view.commands).toEqual(['pause']))
  })

  it('that answers our offer gets pictures', async () => {
    const { client } = await connect('answers')
    await seesPictures(client)
  })

  it.each([
    ['in lower case', (sdp: string) => sdp.replace(FINGERPRINT, (line) => line.toLowerCase())],
    [
      'of the session, not of the media',
      (sdp: string) => {
        const [line = ''] = sdp.match(FINGERPRINT) ?? []
        return sdp.replace(FINGERPRINT, '').replace('t=0 0\r\n', `t=0 0\r\n${line}`)
      },
    ],
    [
      'after one of a weaker hash',
      (sdp: string) =>
        sdp.replace(FINGERPRINT, (line) => `a=fingerprint:sha-1 ${'00:'.repeat(19)}00\r\n${line}`),
    ],
    [
      'after one of another certificate',
      (sdp: string) =>
        sdp.replace(
          FINGERPRINT,
          (line) => `a=fingerprint:sha-256 ${'00:'.repeat(31)}00\r\n${line}`,
        ),
    ],
  ])('with its fingerprint %s', async (_how, written) => {
    const { client } = await connect('offers', { describe: written })
    await seesPictures(client)
  })

  it.each(['offers', 'answers'] as const)('that %s and is the active end', async (how) => {
    const { client } = await connect(how, {
      describe: (sdp) => sdp.replace(/a=setup:\w+/g, 'a=setup:active'),
    })
    await seesPictures(client)
  })

  it.each(['offers', 'answers'] as const)('that %s and loses datagrams at first', async (how) => {
    let sent = 0
    const { client } = await connect(how, {
      handshake: ({ transport }) => {
        const { send } = transport
        const lossy = async (data: Buffer): Promise<void> => {
          sent += 1
          // The end of its flight, and a part of the repeated one.
          if (![3, 5, 6, 8].includes(sent)) await send(data)
        }
        Object.assign(transport, { send: lossy })
      },
    })
    await seesPictures(client)
  })

  it('that sends its addresses later, and asks for ours', async () => {
    const client = new LiveClient({ trickles: true })
    clients.push(client)
    await client.offer(view, false)
    await seesPictures(client)
  })
})

describe('anybody else never gets a picture', () => {
  const refused = async (client: LiveClient, reason: string): Promise<void> => {
    await vi.waitFor(() => expect(view.refusals.length).toBeGreaterThan(0), 4_000)
    expect(view.refusals).toMatchObject([{ deviceId: 615, meta: { sessionId: 'live-1', reason } }])
    expect(Object.keys(view.refusals[0]?.meta ?? {}).toSorted()).toEqual([
      'phase',
      'reason',
      'sessionId',
    ])
    await vi.waitFor(() => expect(view.lines.map((line) => line.message)).toContain('Closing'))
    expect(client.packets).toBe(0)
    expect(view.commands).toEqual([])
  }

  it.each(['offers', 'answers'] as const)('another certificate, that %s', async (how) => {
    const { fingerprint } = await stranger()
    const { client } = await connect(how, { describe: names(fingerprint) })
    await refused(client, 'another certificate')
  })

  it.each([
    'offers',
    'answers',
  ] as const)('the right certificate without its key, that %s', async (how) => {
    const { certificate, fingerprint } = await stranger()
    const { client } = await connect(how, {
      describe: names(fingerprint),
      handshake: (dtls: DtlsConnection) => {
        dtls.cipher.localCert = certificate
      },
    })
    await refused(client, 'no proof of the key')
  })

  it('a client that shows no certificate', async () => {
    const { client } = await connect('answers', {
      handshake: (dtls) => {
        dtls.cipher.localCert = Buffer.alloc(0)
      },
    })
    await refused(client, 'a handshake that is not valid')
  })
})

describe('a connectivity check', () => {
  /** A question that names the hub's side, and has no signature. */
  const question = (sdp: string): Buffer => {
    const name = Buffer.from(`${/a=ice-ufrag:(\S+)/.exec(sdp)?.[1] ?? ''}:abc`)
    const head = Buffer.from('000100002112a442000102030405060708090a0b00060000', 'hex')
    head.writeUInt16BE(4 + name.length, 2)
    head.writeUInt16BE(name.length, 22)
    return Buffer.concat([head, name])
  }

  it('that is not signed has no answer, and is counted at the end', async () => {
    const { sdp } = await view.session.createOffer()
    const [, port] = / 127\.0\.0\.1 (\d+) typ host/.exec(sdp) ?? []
    const socket = createSocket('udp4')
    const heard: Buffer[] = []
    socket.on('message', (data) => heard.push(data))
    socket.send(question(sdp), Number(port), '127.0.0.1')
    await once(socket, 'listening')
    await new Promise((resolve) => setTimeout(resolve, 200))
    socket.close()
    expect(heard).toEqual([])
    await view.session.close()
    expect(view.lines).toContainEqual({
      message: 'ICE checks without our password were not answered',
      deviceId: 615,
      meta: { phase: 'session', sessionId: 'live-1', count: 1 },
    })
  })
})
