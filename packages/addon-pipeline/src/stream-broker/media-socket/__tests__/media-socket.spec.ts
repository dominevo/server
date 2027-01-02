/**
 * The media plane over real connections (planning#1368): who gets in, what one client can make the hub
 * hold, and that every place comes back. The same specs on both carriers: a web socket, and a data
 * channel of the real WebRTC stack. What only one of them has is in `the web socket alone` here and in
 * `media-channel/__tests__/`.
 *
 * Disarm: `reserve` always `null` -> the limits; the gate always `ok` -> "a camera outside the reach";
 * no `abort` in `forget` -> "leaves while the camera is being opened"; the budget always `true` ->
 * "too many messages".
 */
import { MEDIA_CLOSE_CODES, MEDIA_REACH_HEADER, MEDIA_SUBPROTOCOL } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { aacLcConfig } from '../../aac/audio-config.js'
import { openLive } from '../../media-session/__tests__/fixtures/session-rig.js'
import { HELLO_MAX_MS, PEER_STALLED_MS } from '../../media-session/limits.js'
import {
  CAMERA_STREAMS_PER_PERSON,
  SOCKET_MESSAGE_MAX_BYTES,
  SOCKET_MESSAGES_AT_ONCE,
} from '../limits.js'
import { fakeTime, pass, reachOf, SocketRig } from './fixtures/socket-rig.js'

describe.each(['web-socket', 'data-channel'] as const)('on a %s', (carrier) => {
  let rig: SocketRig
  /** The number a reason closes with. A data channel has none. */
  const codeOf = (code: number): number | null => (carrier === 'web-socket' ? code : null)
  beforeEach(async () => {
    rig = await new SocketRig(carrier).start()
  })
  afterEach(async () => {
    vi.useRealTimers()
    await rig.stop()
  })

  describe('the way in', () => {
    it('shows a camera to a person who may watch it, and counts them as watching', async () => {
      const client = await rig.dial()
      expect(rig.lines('media connection opened')).toMatchObject([{ meta: { carrier } }])
      client.open(1, 101)
      await vi.waitFor(() => expect(client.page.units(1).length).toBeGreaterThan(8))
      expect(client.page.said('welcome')).toEqual([
        {
          t: 'welcome',
          limits: { streams: 16 },
          features: ['auto', 'sound', 'sound-only', 'sound-clock', 'values', 'auto-hold'],
          liveProtocolDefault: 'hub',
        },
      ])
      expect(client.page.said('opened')).toMatchObject([{ served: 'low', profiles: ['low'] }])
      expect(client.page.refusals).toEqual([])
      expect(rig.watching(101)).toBe(1)
      expect(rig.attributions).toMatchObject([
        { kind: 'ws-live', label: 'ann', sessionId: client.connectionId },
      ])
      client.leave()
      await vi.waitFor(() => expect(rig.cameras[0]?.closed).toBe(true))
      expect(rig.watching(101)).toBe(0)
    })

    it('a plain request is answered 204 with no body, and holds nothing', async () => {
      expect(await rig.asked()).toEqual({ status: 204, body: '' })
      expect(rig.sources.slots).not.toHaveBeenCalled()
    })

    it('asked with ?default=1, it says the word of the hub as it is now', async () => {
      expect(await rig.asked('?default=1')).toEqual({
        status: 200,
        body: '{"liveProtocolDefault":"hub"}',
      })
      rig.word = 'webrtc'
      expect(await rig.asked('?default=1')).toEqual({
        status: 200,
        body: '{"liveProtocolDefault":"webrtc"}',
      })
      expect(await rig.asked()).toEqual({ status: 204, body: '' })
    })

    it('a word that changes leaves what is open alone', async () => {
      const client = await rig.dial()
      client.open(1, 101)
      await vi.waitFor(() => expect(rig.watching(101)).toBe(1))
      rig.word = 'webrtc'
      const before = client.page.units(1).length
      await vi.waitFor(() => expect(client.page.units(1).length).toBeGreaterThan(before + 5))
      expect(client.closed).toBeNull()
      expect(client.page.said('welcome')).toMatchObject([{ liveProtocolDefault: 'hub' }])
    })

    it.each([
      ['no reach from the hub', { headers: { [MEDIA_REACH_HEADER]: undefined } }, 403, 'no-caller'],
      [
        'a reach that is not whole',
        { headers: { [MEDIA_REACH_HEADER]: 'live=1' } },
        403,
        'no-caller',
      ],
      ['nobody named', { headers: { 'x-dominevo-user-id': undefined } }, 403, 'no-caller'],
    ])('%s: refused', async (_what, options, status, reason) => {
      expect(await rig.refused(options)).toEqual({ status, body: JSON.stringify({ reason }) })
    })

    it('declares what makes the hub judge it', () => {
      expect(rig.plane).toMatchObject({ prefix: 'live-ws', access: 'viewer', websocket: true })
      expect(rig.plane?.mediaReach).toBeDefined()
    })
  })

  it('carries the sound of a camera, and none of one the person may not see', async () => {
    rig.sounds.available.add('low')
    const client = await rig.dial({ reach: reachOf(101) })
    client.page.say({ ...openLive(1, 101), audio: true })
    client.page.say({ ...openLive(2, 102), audio: true })
    await vi.waitFor(() => expect(client.page.units(1).length).toBeGreaterThan(5))
    expect(client.page.said('opened')).toMatchObject([{ stream: 1, audio: true }])
    expect(rig.sounds.streams).toEqual(['low'])
    const config = aacLcConfig({ sampleRate: 16_000, channels: 1 })
    if (config === null) throw new Error('no config')
    const heardAtMs = performance.now()
    rig.sounds.gives({ data: Uint8Array.from([7, 7, 7]), config, heardAtMs, durationMs: 64 })
    await vi.waitFor(() => expect(client.page.sound(1)).toHaveLength(2))
    expect(client.page.sound(1)[1]?.payload).toEqual(Buffer.from([7, 7, 7]))
    expect(client.page.said('audio')).toEqual([{ t: 'audio', stream: 1, on: true, reason: null }])
    client.leave()
    await vi.waitFor(() => expect(rig.sounds.streams).toEqual([]))
  })

  describe('the right to a camera', () => {
    it('a camera outside the reach is answered like one that does not exist, and never opened', async () => {
      const client = await rig.dial({ reach: reachOf(101) })
      client.open(1, 102)
      client.open(2, 999_999)
      await vi.waitFor(() => expect(client.page.said('refused')).toHaveLength(2))
      const [foreign, unknown] = client.page.said('refused')
      expect(foreign).toEqual({ ...unknown, stream: 1 })
      expect(foreign).toMatchObject({ reason: 'not-found', fallback: false })
      expect(rig.sources.slots).not.toHaveBeenCalled()
      expect(rig.lines('media stream refused')).toMatchObject([
        { deviceId: 102 },
        { deviceId: 999_999 },
      ])
    })

    it('the hub ends a connection: said, closed with its code, and the camera is let go', async () => {
      const client = await rig.dial()
      client.open(1, 101)
      await vi.waitFor(() => expect(rig.watching(101)).toBe(1))
      expect(rig.plane?.mediaReach?.end('another', 'access-changed')).toBe(false)
      expect(rig.plane?.mediaReach?.end(client.connectionId, 'access-changed')).toBe(true)
      expect(rig.cameras[0]?.closed).toBe(true)
      await vi.waitFor(() => expect(client.closed).not.toBeNull())
      expect(client.closed?.code).toBe(codeOf(MEDIA_CLOSE_CODES['access-changed']))
      expect(client.page.said('bye')).toEqual([{ t: 'bye', reason: 'access-changed' }])
    })
  })

  describe('the limits', () => {
    it('connections of one person: the newest is refused, another person is not, a place comes back', async () => {
      rig.settings = { ...rig.settings, connectionsPerPerson: 2 }
      const first = await rig.dial()
      await rig.dial()
      expect(await rig.refused()).toEqual({ status: 429, body: '{"reason":"busy"}' })
      await rig.dial({ user: 'bob' })
      expect(first.closed).toBeNull()
      first.leave()
      await vi.waitFor(() => rig.dial())
    })

    it('connections in total', async () => {
      rig.settings = { ...rig.settings, connectionsPerHub: 2 }
      const first = await rig.dial()
      await rig.dial({ user: 'bob' })
      expect((await rig.refused({ user: 'cat' })).status).toBe(429)
      first.leave()
      await vi.waitFor(() => rig.dial({ user: 'cat' }))
    })

    it('streams of one camera over all connections, freed when a stream ends', async () => {
      rig.settings = { ...rig.settings, streamsPerCamera: 1 }
      const ann = await rig.dial()
      const bob = await rig.dial({ user: 'bob' })
      ann.open(1, 101)
      await vi.waitFor(() => expect(ann.page.said('opened')).toHaveLength(1))
      bob.open(1, 101)
      bob.open(2, 102)
      await vi.waitFor(() => expect(bob.page.said('opened')).toMatchObject([{ stream: 2 }]))
      expect(bob.page.said('refused')).toMatchObject([{ stream: 1, reason: 'busy' }])
      ann.page.say({ t: 'close', stream: 1 })
      await vi.waitFor(() => expect(rig.watching(101)).toBe(0))
      bob.open(3, 101)
      await vi.waitFor(() => expect(bob.page.said('opened')).toHaveLength(2))
    })

    it('streams of one camera for one person: places are left for the others, and for other cameras', async () => {
      const one = await rig.dial()
      const two = await rig.dial()
      const third = await rig.dial()
      for (const stream of [1, 2, 3, 4]) {
        one.open(stream, 101)
        two.open(stream, 101)
      }
      await vi.waitFor(() => expect(rig.watching(101)).toBe(CAMERA_STREAMS_PER_PERSON))
      third.open(1, 101)
      third.open(2, 102)
      await vi.waitFor(() => expect(third.page.said('opened')).toMatchObject([{ stream: 2 }]))
      expect(third.page.said('refused')).toMatchObject([{ stream: 1, reason: 'busy' }])
      const bob = await rig.dial({ user: 'bob' })
      bob.open(1, 101)
      await vi.waitFor(() => expect(bob.page.said('opened')).toHaveLength(1))
      one.leave()
      await vi.waitFor(() => expect(rig.watching(101)).toBe(5))
      third.open(3, 101)
      await vi.waitFor(() => expect(third.page.said('opened')).toHaveLength(2))
    })

    it('streams of one connection: the setting is in the welcome and holds', async () => {
      rig.settings = { ...rig.settings, streamsPerConnection: 1 }
      const client = await rig.dial()
      client.open(1, 101)
      client.open(2, 102)
      await vi.waitFor(() =>
        expect(client.page.said('refused')).toMatchObject([{ reason: 'busy' }]),
      )
      expect(client.page.said('welcome')).toEqual([
        {
          t: 'welcome',
          limits: { streams: 1 },
          features: ['auto', 'sound', 'sound-only', 'sound-clock', 'values', 'auto-hold'],
          liveProtocolDefault: 'hub',
        },
      ])
    })
  })

  describe('a client that does not behave', () => {
    it.each([
      ['text that is no message', (): string => 'not json'],
      ['bytes that are no message', (): Buffer => Buffer.from([255, 255, 255])],
    ])('%s: ended', async (_what, garbage) => {
      const client = await rig.dial()
      client.send(garbage())
      await vi.waitFor(() => expect(client.closed?.reason).toBe('protocol-error'))
      expect(rig.lines('media session ended')).toHaveLength(1)
    })

    it('a message over the size: ended, and its cameras are let go', async () => {
      const client = await rig.dial()
      client.open(1, 101)
      await vi.waitFor(() => expect(rig.watching(101)).toBe(1))
      client.send(Buffer.alloc(SOCKET_MESSAGE_MAX_BYTES + 1))
      await vi.waitFor(() => expect(client.closed?.code).toBe(codeOf(1009)))
      expect(rig.cameras[0]?.closed).toBe(true)
      expect(rig.lines('media session ended')).toMatchObject([{ meta: { reason: 'carrier-lost' } }])
    })

    it('too many messages: ended', async () => {
      const client = await rig.dial()
      for (let count = 0; count < SOCKET_MESSAGES_AT_ONCE + 1_000; count += 1) {
        client.send('{"t":"ack","stream":1,"seq":1,"bufferMs":0}')
        if (count % 20 === 0) await client.drained()
      }
      await vi.waitFor(() => expect(client.closed?.reason).toBe('protocol-error'))
      expect(rig.lines('media session ended')).toMatchObject([
        { meta: { detail: 'too many messages' } },
      ])
    })

    it('leaves while the camera is being opened: the opener stops and nothing is attached', async () => {
      let answer = (): void => {}
      vi.mocked(rig.sources.admit).mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            answer = () => resolve({ admit: true })
          }),
      )
      const client = await rig.dial()
      client.open(1, 101)
      await vi.waitFor(() => expect(rig.sources.admit).toHaveBeenCalled())
      client.leave()
      await vi.waitFor(() => expect(rig.lines('media session ended')).toHaveLength(1))
      answer()
      await new Promise((done) => setTimeout(done, 20))
      expect(rig.sources.broker).not.toHaveBeenCalled()
      expect(rig.cameras).toEqual([])
    })
  })

  describe('a client that is silent or does not read', () => {
    it('never says hello: ended in time, and the place is free', async () => {
      rig.settings = { ...rig.settings, connectionsPerHub: 1 }
      fakeTime()
      const client = await rig.dial({ hello: false })
      await pass(HELLO_MAX_MS - 500)
      expect(client.closed).toBeNull()
      await pass(1_000)
      await vi.waitFor(() => expect(client.closed?.reason).toBe('protocol-error'))
      await rig.dial()
    })

    it('never reads: cut, the camera is let go, and the place is free', async () => {
      fakeTime()
      await rig.stop()
      rig = await new SocketRig(carrier).start()
      rig.settings = { ...rig.settings, connectionsPerHub: 1 }
      rig.shape = { gop: 50, pictureBytes: 100_000, keyframeBytes: 400_000 }
      const client = await rig.dial()
      client.open(1, 101)
      await vi.waitFor(() => expect(rig.watching(101)).toBe(1))
      client.stopReading()
      await pass(PEER_STALLED_MS + 5_000)
      expect(rig.lines('media session ended')).toMatchObject([{ meta: { reason: 'peer-stalled' } }])
      expect(rig.cameras[0]?.closed).toBe(true)
      await vi.waitFor(() => rig.dial())
    })
  })

  describe('the end of the plane', () => {
    it('says why on every connection, and is no longer counted', async () => {
      const client = await rig.dial()
      client.open(1, 101)
      await vi.waitFor(() => expect(rig.watching(101)).toBe(1))
      await rig.served?.dispose()
      expect(rig.counts).toBeNull()
      expect(rig.cameras[0]?.closed).toBe(true)
      await vi.waitFor(() => expect(client.closed?.reason).toBe('hub-stopping'))
    })

    it('waits for nobody: a client that does not close does not hold it', async () => {
      const client = await rig.dial()
      client.stopReading()
      fakeTime()
      let done = false
      void rig.served?.dispose().then(() => {
        done = true
      })
      await pass(0)
      await new Promise((turn) => setImmediate(turn))
      expect(done).toBe(true)
    })

    it('a connection that is let in after it is ended like the others', async () => {
      await rig.served?.dispose()
      const late = await rig.dial()
      await vi.waitFor(() => expect(late.closed?.reason).toBe('hub-stopping'))
      expect(late.page.said('bye')).toEqual([{ t: 'bye', reason: 'hub-stopping' }])
    })
  })

  describe('a camera whose source goes away', () => {
    it('its stream ends with a word, and its place and its viewer are free', async () => {
      rig.settings = { ...rig.settings, streamsPerCamera: 1 }
      const client = await rig.dial()
      client.open(1, 101)
      await vi.waitFor(() => expect(rig.watching(101)).toBe(1))
      rig.cameras[0]?.brokerStops()
      expect(rig.watching(101)).toBe(0)
      await vi.waitFor(() =>
        expect(client.page.said('ended')).toMatchObject([{ stream: 1, reason: 'source-lost' }]),
      )
      client.open(2, 101)
      await vi.waitFor(() => expect(rig.watching(101)).toBe(1))
    })
  })
})

describe('the web socket alone', () => {
  let rig: SocketRig
  beforeEach(async () => {
    rig = await new SocketRig().start()
  })
  afterEach(() => rig.stop())

  it('speaks the protocol by its name', async () => {
    const client = await rig.dialSocket()
    expect(client.ws.protocol).toBe(MEDIA_SUBPROTOCOL)
  })

  it.each([
    ['no name for the protocol', []],
    ['another protocol', ['other']],
  ])('%s: refused', async (_what, protocols) => {
    expect(await rig.refused({ protocols })).toEqual({ status: 400, body: '{"reason":"protocol"}' })
  })

  it('too many pings: ended', async () => {
    const client = await rig.dialSocket()
    for (let count = 0; count < SOCKET_MESSAGES_AT_ONCE + 1_000; count += 1) client.ws.ping()
    await vi.waitFor(() => expect(client.closed?.reason).toBe('protocol-error'))
    expect(rig.lines('media session ended')).toMatchObject([
      { meta: { detail: 'too many messages' } },
    ])
  })
})
