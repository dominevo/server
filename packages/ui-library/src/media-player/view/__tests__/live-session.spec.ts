import { MEDIA_CLOSE_CODES } from '@dominevo/types/media-protocol'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FakeSocket } from '../../connection/__tests__/fake-hub'
import type { FallbackReason } from '../fallback'
import { accepts, delivers, flush, type Open, type Rig, rig, type RigOptions } from './view-rig'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const profiles = (view: Rig): readonly string[] => view.opens().map(({ profile }) => profile)

describe('a live view', () => {
  it('opens the camera, draws it, and says when each step was', async () => {
    const view = rig()
    view.session.start()
    await view.drawn()
    expect(view.opens()).toEqual([
      {
        t: 'open',
        stream: 1,
        camera: 615,
        start: { kind: 'live', intent: 'play' },
        profile: 'low',
        accept: { yes: [], no: [] },
        audio: false,
        talk: false,
      },
    ])
    expect(view.events.state.mock.calls.map(([{ state }]) => state)).toEqual([
      'connecting',
      'playing',
    ])
    expect(view.events.drawn).toHaveBeenCalledTimes(1)
    expect(view.events.drawn.mock.calls[0]?.[0]).toMatchObject({
      warmConnection: false,
      carrier: 'websocket',
      codec: 'avc1.64000b',
      codecPath: 'as-is',
      served: 'low',
      waitedFor: null,
      mediaSource: 'plain',
      drawnMs: expect.any(Number),
    })
    expect(view.session.shownCapturedAtMs).toBe(1_000)
    expect(view.events.fallback).not.toHaveBeenCalled()
    expect(view.measureLink).not.toHaveBeenCalled()
  })

  it('says how the opening goes before the picture is on the screen', async () => {
    const view = rig()
    view.session.start()
    expect(view.session.opening).toMatchObject({ connectedMs: null, codec: null, drawnMs: null })
    await flush()
    expect(view.session.shownCodec).toBeNull()
    expect(view.session.opening).toMatchObject({
      warmConnection: false,
      codec: 'avc1.64000b',
      codecPath: 'as-is',
      served: 'low',
      drawnMs: null,
    })
    await view.drawn()
    expect(view.session.opening).toEqual(view.events.drawn.mock.calls[0]?.[0])
    expect(view.session.shownCodec).toBe('avc1.64000b')
  })

  it('asks the decoder when the hub does not know, and opens again with a new number', async () => {
    const h265 = 'hvc1.1.6.L93.90'
    const view = rig({
      canPlay: (mime) => mime.includes('avc1'),
      onOpen: (open, socket) => {
        const { stream, accept } = open
        if (!accept.no.includes(h265)) {
          const reason = 'codec-unasked'
          return socket.say({
            t: 'refused',
            stream,
            command: 'open',
            reason,
            fallback: false,
            codec: h265,
          })
        }
        accepts(open, socket, { codecPath: 'converted' })
        delivers(socket, stream)
      },
    })
    view.session.start()
    await view.drawn()
    expect(view.opens().map(({ stream, accept }) => [stream, accept.no])).toEqual([
      [1, []],
      [2, [h265]],
    ])
    expect(view.events.drawn.mock.calls[0]?.[0]).toMatchObject({ codecPath: 'converted' })
  })

  it('leaves one stream after five taps in a second', async () => {
    const view = rig()
    for (let tap = 0; tap < 5; tap += 1) {
      const session = tap === 0 ? view.session : view.make()
      session.start()
      await flush(200)
      if (tap < 4) session.close()
    }
    expect(view.hub.sockets).toHaveLength(1)
    expect(view.openStreams()).toHaveLength(1)
  })

  it('makes another connection when a warm one gives no sign of life', async () => {
    let gone = false
    const view = rig({ answers: () => !gone || view.hub.sockets.length > 1 })
    view.link.warmUp()
    await flush(5_000)
    gone = true
    view.session.start()
    await flush(300)
    await view.drawn()
    expect(view.hub.sockets).toHaveLength(2)
    expect(view.events.drawn).toHaveBeenCalledTimes(1)
    expect(view.events.fallback).not.toHaveBeenCalled()
  })

  it('goes on without a word when its rights changed, also when only the code arrives', async () => {
    const view = rig()
    view.session.start()
    await view.drawn()
    for (const lost of [1, 2, 3]) {
      view.hub.last().drop(MEDIA_CLOSE_CODES['access-changed'])
      await view.drawn()
      expect(view.hub.sockets).toHaveLength(lost + 1)
    }
    // A reopen is nobody's tap: it wakes no camera.
    expect(view.opens().map(({ start }) => 'intent' in start && start.intent)).toEqual([
      'play',
      'glance',
      'glance',
      'glance',
    ])
    expect(view.events.fallback).not.toHaveBeenCalled()
    expect(view.events.state.mock.calls.map(([{ state }]) => state)).not.toContain('error')
    expect(
      view.events.state.mock.calls.filter(([{ state }]) => state === 'connecting'),
    ).toHaveLength(1)
  })

  it('keeps the picture when the hub is reached at another address', async () => {
    const view = rig()
    view.session.start()
    await view.drawn()
    view.link.moveTo('https://other.example')
    await flush()
    // Both are open until the new one is on the screen.
    expect(view.openStreams()).toHaveLength(2)
    await view.drawn()
    expect(view.openStreams()).toHaveLength(1)
    expect(view.hub.sockets[0]?.closedWith).toBe(MEDIA_CLOSE_CODES.normal)
    expect(view.screen.source().buffer?.appends.length).toBeGreaterThan(1)
    expect(view.events.state).toHaveBeenCalledTimes(2)
  })

  it('asks once more when an old connection does not know the camera', async () => {
    const view = rig({
      onOpen: (open, socket) => {
        if (view.hub.sockets.length > 1) {
          accepts(open, socket)
          return delivers(socket, open.stream)
        }
        const { stream } = open
        socket.say({ t: 'refused', stream, command: 'open', reason: 'not-found', fallback: false })
      },
    })
    view.link.warmUp()
    await flush(31_000)
    view.session.start()
    await view.drawn()
    expect(view.events.drawn).toHaveBeenCalledTimes(1)
  })

  it('waits in the background, and opens again when the page is back', async () => {
    const view = rig()
    view.session.start()
    await view.drawn()
    view.session.hidden()
    view.hub.last().drop(1006)
    await flush(60_000)
    expect(view.hub.sockets).toHaveLength(1)
    view.session.visible()
    await view.drawn()
    expect(view.hub.sockets).toHaveLength(2)
    expect(view.openStreams()).toHaveLength(1)
    expect(view.events.fallback).not.toHaveBeenCalled()
  })
})

describe('another quality', () => {
  it('is opened beside the picture, which goes when the new one is on the screen', async () => {
    const view = rig()
    view.session.start()
    await view.drawn()
    view.session.setQuality('high')
    await flush()
    expect(view.openStreams()).toEqual([1, 2])
    await view.drawn()
    expect(view.openStreams()).toEqual([2])
    expect(view.events.served.mock.calls.at(-1)?.[0].served).toBe('high')
  })

  it('replaces the picture where the hub allows one stream, and the last picture stays', async () => {
    const view = rig({ streams: 1 })
    view.session.start()
    await view.drawn()
    view.session.setQuality('high')
    await flush()
    expect(view.openStreams()).toEqual([2])
    expect(view.screen.video.hasAttribute('src')).toBe(true)
    expect(view.events.fallback).not.toHaveBeenCalled()
  })
})

describe('"Automatic"', () => {
  const automatic = (more: RigOptions = {}): Rig => rig({ quality: 'auto', mbps: 60, ...more })

  it('starts small, climbs once after the first picture, and lets the first stream go at once', async () => {
    const view = automatic()
    view.session.start()
    await flush()
    expect(profiles(view)).toEqual(['low'])
    expect(view.measureLink).not.toHaveBeenCalled()
    await view.drawn()
    expect(view.events.drawn.mock.calls[0]?.[0].served).toBe('low')
    expect(profiles(view)).toEqual(['low', 'high'])
    await view.drawn()
    expect(view.openStreams()).toEqual([2])
    expect(view.events.climbed.mock.calls.map(([report]) => report)).toEqual([
      expect.objectContaining({ to: 'high', outcome: 'up', mbps: 60, tookMs: expect.any(Number) }),
    ])
    expect(view.events.drawn).toHaveBeenCalledTimes(1)
  })

  it.each<[string, RigOptions, string]>([
    ['the link is slow', { mbps: 1 }, 'link-slow'],
    ['the hub allows one stream', { streams: 1 }, 'stream-limit'],
  ])('stays when %s', async (_name, options, detail) => {
    const view = automatic(options)
    view.session.start()
    await view.drawn()
    expect(view.events.climbed.mock.calls[0]?.[0]).toMatchObject({ outcome: 'held', detail })
    expect(view.openStreams()).toEqual([1])
  })

  it('does not carry the same pictures twice', async () => {
    const view = automatic({
      onOpen: (open, socket) => {
        accepts(open, socket, { served: 'low' })
        delivers(socket, open.stream)
      },
    })
    view.session.start()
    await view.drawn()
    expect(view.events.climbed.mock.calls[0]?.[0]).toMatchObject({
      outcome: 'held',
      detail: 'nothing-better',
    })
    expect(view.openStreams()).toEqual([1])
  })

  it('stays small when the climb does not start, and does not go to the other transport', async () => {
    const view = automatic({
      onOpen: (open, socket) => {
        accepts(open, socket)
        if (open.profile === 'low') delivers(socket, open.stream)
      },
    })
    view.session.start()
    await view.drawn()
    // The small picture goes on meanwhile.
    for (let at = 120; at < 6_000; at += 40) {
      view.hub.last().picture(1, at)
      await flush(40)
      view.screen.draw()
    }
    expect(view.events.climbed.mock.calls[0]?.[0]).toMatchObject({
      outcome: 'did-not-start',
      to: 'high',
    })
    expect(view.openStreams()).toEqual([1])
    expect(view.events.fallback).not.toHaveBeenCalled()
  })

  it('goes on small when the climbed stream arrives and is never drawn', async () => {
    const view = automatic()
    view.session.start()
    await view.drawn()
    // It took the place of the small one in the buffer, and then nothing appears.
    await flush(5_000)
    expect(view.events.climbed.mock.calls[0]?.[0]).toMatchObject({ outcome: 'did-not-start' })
    await view.drawn()
    expect(profiles(view)).toEqual(['low', 'high', 'low'])
    expect(view.openStreams()).toEqual([3])
    expect(view.events.fallback).not.toHaveBeenCalled()
  })

  it('steps back once when the climbed stream stalls; only stalls of the small one end it', async () => {
    const view = automatic()
    view.session.start()
    await view.drawn()
    await view.drawn()
    await flush(1_500)
    expect(view.events.climbed.mock.calls.map(([{ outcome }]) => outcome)).toEqual([
      'up',
      'stalled',
    ])
    expect(profiles(view)).toEqual(['low', 'high', 'low'])
    await view.drawn()
    expect(view.openStreams()).toEqual([3])
    for (const stall of [1, 2, 3]) {
      expect(view.events.fallback).not.toHaveBeenCalled()
      await flush(1_500)
      if (stall < 3) await view.drawn()
    }
    expect(view.events.fallback).toHaveBeenCalledExactlyOnceWith('stalls', null, expect.anything())
    expect(view.events.climbed).toHaveBeenCalledTimes(2)
    expect(profiles(view)).toEqual(['low', 'high', 'low'])
  })
})

describe('to the other transport', () => {
  const refuses =
    (
      reason: 'source-unavailable' | 'not-found' | 'codec-unsupported' | 'battery-asleep',
      fallback: boolean,
    ) =>
    ({ stream }: Open, socket: FakeSocket): void =>
      socket.say({ t: 'refused', stream, command: 'open', reason, fallback })

  const cases: readonly [FallbackReason, string, RigOptions, (view: Rig) => Promise<void>][] = [
    [
      'no-media-source',
      'the browser has no media source',
      { noMediaSource: true },
      async () => undefined,
    ],
    [
      'insecure-address',
      'a page cannot connect to the address',
      { dials: false },
      async () => undefined,
    ],
    [
      'ticket-refused',
      'the ticket is refused',
      { mint: async () => ({ ok: false, detail: 'no' }) },
      async () => undefined,
    ],
    [
      'ticket-late',
      'the ticket is late',
      { mint: () => new Promise(() => undefined) },
      () => flush(1_500),
    ],
    ['no-connection', 'the hub does not answer', { answers: () => false }, () => flush(3_000)],
    ['no-picture', 'no picture follows', { onOpen: accepts }, () => flush(5_000)],
    [
      'hub-asked',
      'the hub says so',
      { onOpen: refuses('source-unavailable', true) },
      async () => undefined,
    ],
    [
      'buffer-error',
      'the decoder gives up',
      {},
      async (view) => {
        await view.drawn()
        view.screen.video.dispatchEvent(new Event('error'))
      },
    ],
    [
      'connection-lost',
      'the connection is lost twice in a minute',
      {},
      async (view) => {
        for (const _ of [1, 2]) {
          await view.drawn()
          view.hub.last().drop(1006)
        }
      },
    ],
    [
      'sound',
      'sound is asked for',
      {},
      async (view) => {
        await view.drawn()
        view.session.handOver('sound')
      },
    ],
  ]
  it.each(cases)('%s: %s', async (reason, _name, options, until) => {
    const view = rig(options)
    view.session.start()
    await flush()
    await until(view)
    await flush()
    expect(view.events.fallback.mock.calls.map(([said]) => said)).toEqual([reason])
    // It does not come back by itself, and leaves no stream behind.
    await flush(120_000)
    expect(view.events.fallback).toHaveBeenCalledTimes(1)
    expect(view.openStreams()).toEqual([])
  })

  it('keeps the last picture until its owner draws the other one', async () => {
    const view = rig()
    view.session.start()
    await view.drawn()
    view.session.handOver('sound')
    expect(view.screen.video.hasAttribute('src')).toBe(true)
    view.session.close()
    expect(view.screen.video.hasAttribute('src')).toBe(false)
  })

  it.each([
    'not-found',
    'codec-unsupported',
    'battery-asleep',
  ] as const)('not for %s: the other one would say the same', async (reason) => {
    const view = rig({ onOpen: refuses(reason, false) })
    view.session.start()
    await flush(60_000)
    expect(view.events.fallback).not.toHaveBeenCalled()
    expect(view.events.state).toHaveBeenLastCalledWith({ state: 'error', reason })
  })

  it('not while a camera wakes or is being converted', async () => {
    const view = rig({
      onOpen: (open, socket) => {
        socket.say({ t: 'state', stream: open.stream, state: 'waking' })
        setTimeout(() => {
          accepts(open, socket)
          delivers(socket, open.stream)
        }, 12_000)
      },
    })
    view.session.start()
    await flush(12_000)
    await view.drawn()
    expect(view.events.fallback).not.toHaveBeenCalled()
    expect(view.events.state).toHaveBeenCalledWith({ state: 'connecting', waitingFor: 'waking' })
    expect(view.events.drawn.mock.calls[0]?.[0]).toMatchObject({ waitedFor: 'waking' })
  })

  it('leaves the other views of the connection alone', async () => {
    const view = rig()
    view.session.start()
    await view.drawn()
    const other = view.make()
    other.start()
    await flush()
    view.session.handOver('command')
    await flush()
    expect(view.openStreams()).toEqual([2])
    expect(view.hub.sockets).toHaveLength(1)
  })
})
