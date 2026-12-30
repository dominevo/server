/**
 * Talking through a camera on a real connection of either kind (planning#1368): the page opened a talk
 * session with its gated request, and its stream becomes the voice.
 *
 * Disarm (each was run): the talk desk made for the user id -> every talk; no `mayPlay(camera, 'talk')`
 * in `StreamTalks.command` -> "no right to talk"; `talks.forget` left out of `endStream` -> "closed";
 * `talks.close` left out of `finish` -> "the hub ends"; `offers` always true -> "tells the truth".
 */
import {
  CALLER_CREDENTIAL_HEADER,
  encodeMediaMessage,
  type HubConnectionEnd,
} from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openLive } from '../../media-session/__tests__/fixtures/session-rig.js'
import { type FakeIntercom, fakeIntercom, quietLogger } from '../../talk/__tests__/talk-fixtures.js'
import { TalkLeases } from '../../talk/talk-lease.js'
import { createTalkSessions, type TalkSessions } from '../../talk/talk-sessions.js'
import { type DialOptions, type MediaClient, reachOf, SocketRig } from './fixtures/socket-rig.js'

const CAMERA = 101

describe.each(['web-socket', 'data-channel'] as const)('talk on a %s', (carrier) => {
  let rig: SocketRig
  let intercom: FakeIntercom
  let leases: TalkLeases
  let sessions: TalkSessions
  /** When the page sent `talk.start`: its voice says how long after that it was spoken. */
  let startedAt = 0

  beforeEach(async () => {
    intercom = fakeIntercom()
    leases = new TalkLeases()
    sessions = createTalkSessions({ logger: quietLogger(), intercom, leases })
    const talk = { sessions: () => sessions, hasIntercom: (id: number) => intercom.hasIntercom(id) }
    rig = await new SocketRig(carrier, undefined, talk).start()
  })
  afterEach(async () => {
    await rig.stop()
    await sessions.dispose()
  })

  /** The gated request of the page, as the talk plane hands it on. */
  const session = (owner = 'login-of-ann', deviceId = CAMERA) =>
    sessions.open({ deviceId, owner, sid: null })

  async function watching(options: DialOptions = {}, camera = CAMERA): Promise<MediaClient> {
    const client = await rig.dial(options)
    client.page.say({ ...openLive(1, camera), talk: true })
    await vi.waitFor(() => expect(client.page.units(1).length).toBeGreaterThan(0))
    return client
  }

  async function talking(): Promise<MediaClient> {
    const client = await watching()
    const { sid } = await session()
    startedAt = performance.now()
    client.page.say({ t: 'talk.start', stream: 1, talkSid: sid })
    await vi.waitFor(() => expect(client.page.said('talk.started')).toHaveLength(1))
    return client
  }

  const say = (client: MediaClient, seq: number, bytes = 320): void => {
    const timeMs = Math.round(performance.now() - startedAt)
    const header = { kind: 'voice', seq, timeMs, epoch: 0, run: 0, stream: 1 } as const
    client.send(Buffer.from(encodeMediaMessage(header, new Uint8Array(bytes).fill(seq + 1))))
  }

  const isFree = () => vi.waitFor(() => expect(leases.holderOf(CAMERA)).toBeNull())

  it('carries the voice to the camera, confirms it, and the pictures go on', async () => {
    const client = await talking()
    expect(client.page.said('welcome')[0]?.features).toContain('talk')
    expect(client.page.said('opened')[0]?.talk).toBe(true)
    for (const seq of [0, 1, 2]) say(client, seq)
    await vi.waitFor(() => expect(intercom.frames).toHaveLength(3))
    expect(intercom.frames.map((f) => Buffer.from(f.audioBase64, 'base64')[0])).toEqual([1, 2, 3])
    expect(client.page.said('talk.ack').at(-1)).toMatchObject({ stream: 1, seq: 2 })
    const pictures = client.page.units(1).length
    await vi.waitFor(() => expect(client.page.units(1).length).toBeGreaterThan(pictures + 5))
    client.page.say({ t: 'talk.stop', stream: 1 })
    await vi.waitFor(() =>
      expect(client.page.said('talk.ended')).toMatchObject([{ reason: 'stopped' }]),
    )
    await isFree()
    expect(rig.lines('media stream talk started')).toMatchObject([{ deviceId: CAMERA }])
  })

  it('refuses the session of another person and of another camera alike', async () => {
    const client = await watching()
    const others = [await session('login-of-bob'), await session(undefined, 102)]
    for (const { sid } of others) client.page.say({ t: 'talk.start', stream: 1, talkSid: sid })
    client.page.say({ t: 'talk.start', stream: 1, talkSid: 'made-up' })
    await vi.waitFor(() => expect(client.page.said('talk.refused')).toHaveLength(3))
    expect(client.page.said('talk.refused').map((r) => r.reason)).toEqual([
      'session-gone',
      'session-gone',
      'session-gone',
    ])
    expect(rig.lines('media stream talk refused')).toHaveLength(3)
    expect(JSON.stringify(vi.mocked(rig.logger.info).mock.calls)).not.toContain(others[0]?.sid)
  })

  it('refuses the session of another login of the same person', async () => {
    const client = await watching({ login: 'tablet' })
    const phone = await session('phone')
    client.page.say({ t: 'talk.start', stream: 1, talkSid: phone.sid })
    await vi.waitFor(() =>
      expect(client.page.said('talk.refused')).toMatchObject([{ reason: 'session-gone' }]),
    )
    expect(sessions.find(CAMERA, phone.sid, 'phone')).toBe(phone)
  })

  it('a connection the hub names no login for shows the camera and does not talk', async () => {
    const client = await watching({ headers: { [CALLER_CREDENTIAL_HEADER]: undefined } })
    const { sid } = await session()
    client.page.say({ t: 'talk.start', stream: 1, talkSid: sid })
    await vi.waitFor(() =>
      expect(client.page.said('talk.refused')).toMatchObject([{ reason: 'talk-unsupported' }]),
    )
    expect(client.page.said('opened')).toMatchObject([{ talk: false }])
  })

  it('refuses a person with no right to talk, whatever session they name', async () => {
    const reach = { ...reachOf(CAMERA), talk: new Set<number>() }
    const client = await watching({ reach })
    expect(client.page.said('opened')[0]?.talk).toBe(false)
    client.page.say({ t: 'talk.start', stream: 1, talkSid: (await session()).sid })
    await vi.waitFor(() =>
      expect(client.page.said('talk.refused')).toMatchObject([{ reason: 'not-found' }]),
    )
  })

  it('tells the truth about a camera without a speaker', async () => {
    intercom.bound = false
    const client = await watching()
    expect(client.page.said('opened')[0]?.talk).toBe(false)
  })

  it('a second voice of the same session is busy, and the first goes on', async () => {
    const first = await talking()
    const second = await watching()
    second.page.say({ t: 'talk.start', stream: 1, talkSid: (await session()).sid })
    await vi.waitFor(() =>
      expect(second.page.said('talk.refused')).toMatchObject([{ reason: 'busy' }]),
    )
    say(first, 0)
    await vi.waitFor(() => expect(intercom.frames).toHaveLength(1))
  })

  it('a frame that was spoken too long ago does not reach the camera, and is confirmed', async () => {
    const client = await talking()
    say(client, 0)
    // Room in front of zero: a frame of now, stamped as one of 400 ms ago.
    await new Promise((done) => setTimeout(done, 500))
    startedAt += 400
    say(client, 1)
    startedAt -= 400
    say(client, 2)
    await vi.waitFor(() => expect(intercom.frames).toHaveLength(2))
    expect(client.page.said('talk.ack').map((ack) => ack.seq)).toEqual([0, 1, 2])
    expect(intercom.frames.map((f) => Buffer.from(f.audioBase64, 'base64')[0])).toEqual([1, 3])
  })

  it('a frame that is too long is not taken, and the talk goes on', async () => {
    const client = await talking()
    say(client, 0, 321)
    say(client, 1)
    await vi.waitFor(() => expect(intercom.frames).toHaveLength(1))
    expect(client.page.said('talk.ack').map((ack) => ack.seq)).toEqual([1])
  })

  it('gives the speaker back when the stream is closed', async () => {
    const client = await talking()
    client.page.say({ t: 'close', stream: 1 })
    await vi.waitFor(() =>
      expect(client.page.said('talk.ended')).toMatchObject([{ reason: 'stopped' }]),
    )
    await isFree()
  })

  it('gives the speaker back when the link is lost', async () => {
    const client = await talking()
    client.leave()
    await isFree()
    expect(intercom.ended).toEqual(['camera-1'])
  })

  it.each([
    'access-changed',
    'signed-out',
    'credential-expired',
  ] as const)('says why before the goodbye when the hub ends the connection: %s', async (reason: HubConnectionEnd) => {
    const client = await talking()
    rig.plane?.mediaReach?.end(client.connectionId, reason)
    await vi.waitFor(() => expect(client.page.said('bye')).toMatchObject([{ reason }]))
    const last = client.page.texts.filter(({ t }) => t === 'talk.ended' || t === 'bye')
    expect(last).toMatchObject([{ t: 'talk.ended', reason: 'access-changed' }, { t: 'bye' }])
    await isFree()
  })
})
