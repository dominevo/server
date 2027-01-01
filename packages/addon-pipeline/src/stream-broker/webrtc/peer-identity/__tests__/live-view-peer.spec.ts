/**
 * Who is at the other end of the live view (planning#1707), on the real WebRTC stack: the client of the
 * description gets pictures and is obeyed, whoever described itself first and however its fingerprint is
 * written; nobody else does.
 *
 * Disarm: no `guardPeer` in `createOffer` / `handleOffer` -> every "never" of that direction; no
 * `certificateRequest` -> "the hub offers: pictures"; no `hasIntegrity` -> "not signed"; no `watchUnnamed`
 * -> "without a fingerprint"; in the library, a weaker hash preferred -> "wrong strongest hash", any
 * certificate taken -> every "another certificate" and "from anybody else", early media kept -> "when it
 * answers: its sound".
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

/** A datagram with the record that changes to the agreed keys, which goes with the last message. */
function endsTheHandshake(datagram: Buffer): boolean {
  const CHANGE_CIPHER_SPEC = 20
  const HEADER = 13
  for (let at = 0; at + HEADER <= datagram.length; ) {
    if (datagram[at] === CHANGE_CIPHER_SPEC) return true
    at += HEADER + datagram.readUInt16BE(at + 11)
  }
  return false
}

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
    let lost = 0
    const { client } = await connect(how, {
      handshake: ({ transport }) => {
        const { send } = transport
        const lossy = async (data: Buffer): Promise<void> => {
          // The end of its last flight, and the first repeat of it: the third one arrives.
          if (lost < 2 && endsTheHandshake(data)) lost += 1
          else await send(data)
        }
        Object.assign(transport, { send: lossy })
      },
    })
    await seesPictures(client)
    expect(lost).toBe(2)
  })

  it('that sends its addresses later, and asks for ours', async () => {
    const client = new LiveClient({ trickles: true })
    clients.push(client)
    await client.offer(view, false)
    await seesPictures(client)
  })
})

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
  expect(view.heard).toEqual([])
}

describe('anybody else never gets a picture', () => {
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

  it.each([
    'offers',
    'answers',
  ] as const)('a wrong strongest hash beside a right weaker one, that %s', async (how) => {
    const wrong = `a=fingerprint:sha-512 ${'00:'.repeat(63)}00\r\n`
    const { client } = await connect(how, {
      describe: (sdp) => sdp.replace(FINGERPRINT, (line) => `${line}${wrong}`),
    })
    await refused(client, 'another certificate')
  })

  it.each([
    'offers',
    'answers',
  ] as const)('a description without a fingerprint, that %s', async (how) => {
    const { client } = await connect(how, { describe: (sdp) => sdp.replace(FINGERPRINT, '') })
    await refused(client, 'no certificate named')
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

describe('what a peer sends before it is checked', () => {
  const EARLY = Buffer.from([1, 2, 3, 4])
  const LATER = Buffer.from([5, 6, 7, 8])

  /**
   * Speaks ahead of the certificate it shows. Once it hears from the hub it gives a command on its
   * channel (when it offers) or speaks again (when it answers).
   */
  const eager = async (
    how: 'offers' | 'answers',
    describe: (sdp: string) => string = (sdp) => sdp,
  ) => {
    let early = 0
    const client: LiveClient = new LiveClient({
      speaks: true,
      // The side that shows its certificate last: nothing of the other one waits for it.
      describe: (sdp) => describe(sdp.replace(/a=setup:\w+/g, 'a=setup:active')),
      handshake: ({ transport }) => {
        const { send } = transport
        const speaksFirst = async (data: Buffer): Promise<void> => {
          // The message with its certificate.
          if (data[0] === 22 && data[13] === 11) {
            early += 1
            await client.speakNow(EARLY, 1)
          }
          await send(data)
        }
        Object.assign(transport, { send: speaksFirst })
      },
    })
    clients.push(client)
    if (how === 'offers') {
      const channel = await client.offer(view)
      channel.stateChanged.subscribe((state) => {
        if (state === 'open') channel.send('pause')
      })
    } else {
      client.peer.connectionStateChange.subscribe((state) => {
        if (state === 'connected') void client.speakNow(LATER, 2)
      })
      await client.answer(view)
    }
    return { client, spokeEarly: () => early > 0 }
  }

  it('is not acted upon when it offers: its command is taken once it is checked', async () => {
    const { client, spokeEarly } = await eager('offers')
    await seesPictures(client)
    await vi.waitFor(() => expect(view.commands).toEqual(['pause']))
    expect(spokeEarly()).toBe(true)
    expect(view.heard).toEqual([])
  })

  it('is not acted upon when it answers: its sound is heard once it is checked', async () => {
    const { client, spokeEarly } = await eager('answers')
    await seesPictures(client)
    await vi.waitFor(() => expect(view.heard).toEqual([LATER]))
    expect(spokeEarly()).toBe(true)
  })

  it.each([
    'offers',
    'answers',
  ] as const)('is never acted upon from anybody else, that %s', async (how) => {
    const { fingerprint } = await stranger()
    const { client, spokeEarly } = await eager(how, names(fingerprint))
    await new Promise((resolve) => setTimeout(resolve, 500))
    expect({ heard: view.heard, commands: view.commands, packets: client.packets }).toEqual({
      heard: [],
      commands: [],
      packets: 0,
    })
    expect(spokeEarly()).toBe(true)
    await refused(client, 'another certificate')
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
