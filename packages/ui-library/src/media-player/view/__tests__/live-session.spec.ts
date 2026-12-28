import { MEDIA_CLOSE_CODES } from '@dominevo/types/media-protocol'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FakeSocket } from '../../connection/__tests__/fake-hub'
import type { FailureReason, HandOverReason, MissingFunction } from '../reasons'
import type { LiveViewState } from '../session-types'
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
    expect(view.events.handOver).not.toHaveBeenCalled()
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
    expect(view.events.handOver).not.toHaveBeenCalled()
  })

  it('goes on without a word when its rights changed, also when only the code arrives', async () => {
    const view = rig()
    view.session.start()
    await view.drawn()
    for (const lost of [1, 2, 3]) {
      await flush(900)
      view.screen.draw()
      view.hub.last().drop(MEDIA_CLOSE_CODES['access-changed'])
      // The third in a row is no longer answered at once.
      await flush(lost === 3 ? 2_000 : lost === 2 ? 1_000 : 0)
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
    expect(view.events.handOver).not.toHaveBeenCalled()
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
    expect(view.events.handOver).not.toHaveBeenCalled()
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
    expect(view.events.handOver).not.toHaveBeenCalled()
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
    expect(view.events.handOver).not.toHaveBeenCalled()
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
    expect(view.events.handOver).not.toHaveBeenCalled()
  })

  it('steps back once when the climbed stream stalls; a stall of the small one is left alone', async () => {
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
    for (const _ of [1, 2, 3, 4]) {
      await flush(1_500)
      await view.drawn()
    }
    expect(view.events.handOver).not.toHaveBeenCalled()
    expect(view.events.trouble).not.toHaveBeenCalled()
    expect(view.events.climbed).toHaveBeenCalledTimes(2)
    expect(profiles(view)).toEqual(['low', 'high', 'low'])
  })
})

const refuses =
  (
    reason: 'source-unavailable' | 'not-found' | 'codec-unsupported' | 'battery-asleep' | 'scope',
    fallback = false,
  ) =>
  ({ stream }: Open, socket: FakeSocket): void =>
    socket.say({ t: 'refused', stream, command: 'open', reason, fallback })

describe('to the other transport', () => {
  const missing =
    (reason: MissingFunction) =>
    async (view: Rig): Promise<void> => {
      await view.drawn()
      view.session.handOver(reason)
    }
  const cases: readonly [HandOverReason, string, RigOptions, (view: Rig) => Promise<void>][] = [
    ['no-media-source', 'a browser without one', { noMediaSource: true }, async () => undefined],
    ['insecure-address', 'an address a page cannot reach', { dials: false }, async () => undefined],
    [
      'hub-cannot',
      'a hub without this protocol',
      { mint: async () => ({ ok: false, why: 'not-offered', detail: 'no' }) },
      async () => undefined,
    ],
    [
      'command',
      'a hub that does not serve the command',
      {
        onOpen: ({ stream }, socket) =>
          socket.say({
            t: 'refused',
            stream,
            command: 'open',
            reason: 'command-unsupported',
            fallback: true,
          }),
      },
      async () => undefined,
    ],
    ['sound', 'sound is asked for', {}, missing('sound')],
    ['talk', 'the person wants to talk', {}, missing('talk')],
  ]
  it.each(cases)('%s: %s', async (reason, _name, options, until) => {
    const view = rig(options)
    view.session.start()
    await flush()
    await until(view)
    await flush()
    expect(view.events.handOver.mock.calls.map(([said]) => said)).toEqual([reason])
    // It does not come back by itself, and leaves no stream behind.
    await flush(120_000)
    expect(view.events.handOver).toHaveBeenCalledTimes(1)
    expect(view.events.trouble).not.toHaveBeenCalled()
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
    expect(view.events.handOver).not.toHaveBeenCalled()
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

describe('a failure stays here', () => {
  const said = (view: Rig): readonly LiveViewState[] =>
    view.events.state.mock.calls.map(([state]) => state)
  const reasons = (view: Rig): readonly FailureReason[] =>
    view.events.trouble.mock.calls.map(([{ reason }]) => reason)

  /** Each happens for as long as it lasts, and then the hub is well again. */
  const cases: readonly [FailureReason, string, (isBad: () => boolean) => RigOptions][] = [
    [
      'ticket-refused',
      'the ticket is refused',
      (isBad) => ({
        mint: async () =>
          isBad() ? { ok: false, why: 'failed', detail: 'no' } : { ok: true, ticket: 't' },
      }),
    ],
    [
      'ticket-late',
      'the ticket is late',
      (isBad) => ({
        mint: () =>
          isBad() ? new Promise(() => undefined) : Promise.resolve({ ok: true, ticket: 't' }),
      }),
    ],
    ['no-connection', 'the hub does not answer', (isBad) => ({ answers: () => !isBad() })],
    [
      'no-picture',
      'no picture follows',
      (isBad) => ({
        onOpen: (open, socket) => {
          accepts(open, socket)
          if (!isBad()) delivers(socket, open.stream)
        },
      }),
    ],
    [
      'no-source',
      'the camera is not there, also when the hub would send the view away',
      (isBad) => ({
        onOpen: (open, socket) => {
          if (isBad()) return refuses('source-unavailable', true)(open, socket)
          accepts(open, socket)
          delivers(socket, open.stream)
        },
      }),
    ],
    [
      'no-source',
      'the stream breaks in the hub',
      (isBad) => ({
        onOpen: (open, socket) => {
          accepts(open, socket)
          if (!isBad()) return delivers(socket, open.stream)
          socket.say({ t: 'ended', stream: open.stream, reason: 'failed', fallback: true })
        },
      }),
    ],
  ]
  it.each(cases)('%s: %s', async (reason, _name, optionsOf) => {
    let isBad = true
    const view = rig(optionsOf(() => isBad))
    view.session.start()
    await flush(29_000)
    expect(new Set(reasons(view))).toEqual(new Set([reason]))
    // The first failure is not worth a word, the next ones are.
    expect(said(view).slice(0, 3)).toEqual([
      { state: 'connecting', waitingFor: null },
      { state: 'connecting', waitingFor: null },
      { state: 'trying-again', reason, isLong: false },
    ])
    await flush(1_500)
    expect(said(view).at(-1)).toEqual({ state: 'trying-again', reason, isLong: true })
    // Attempts go on, and their number has a limit: a picture may take 5 s to be missed.
    await flush(270_000)
    expect(view.events.trouble.mock.calls.length).toBeGreaterThan(10)
    expect(view.events.trouble.mock.calls.length).toBeLessThan(20)
    isBad = false
    for (let at = 0; at < 35_000 && said(view).at(-1)?.state !== 'playing'; at += 500) {
      await flush(500)
      view.screen.draw()
    }
    expect(said(view).at(-1)).toEqual({ state: 'playing' })
    expect(view.events.handOver).not.toHaveBeenCalled()
  })

  it('is tried again at once, then after 1, 2, 4, 8, 16 and at most 30 seconds', async () => {
    const view = rig({ onOpen: refuses('source-unavailable') })
    view.session.start()
    await flush(150_500)
    expect(view.events.trouble.mock.calls.map(([{ againInMs }]) => againInMs / 1000)).toEqual([
      0, 1, 2, 4, 8, 16, 30, 30, 30, 30,
    ])
    expect(view.opens()).toHaveLength(10)
  })

  it('does not wait for the next attempt when the network is back, the page is back or a person asks', async () => {
    const wakes: readonly ((view: Rig) => void)[] = [
      ({ session }) => session.tryNow(),
      ({ session }) => session.reconnect(),
      ({ session }) => {
        session.hidden()
        session.visible()
      },
    ]
    for (const wake of wakes) {
      const view = rig({ onOpen: refuses('source-unavailable') })
      view.session.start()
      await flush(40_000)
      const before = view.opens().length
      wake(view)
      await flush()
      // At once, and once more: the pauses start from the beginning.
      expect(view.opens()).toHaveLength(before + 2)
      view.session.close()
    }
  })

  it('says it has been long also when the next attempt is far away', async () => {
    const view = rig({ onOpen: refuses('source-unavailable') })
    view.session.start()
    await flush(29_900)
    expect(said(view).at(-1)).toMatchObject({ isLong: false })
    await flush(200)
    expect(said(view).at(-1)).toMatchObject({ isLong: true })
    expect(view.events.trouble).toHaveBeenCalledTimes(6)
  })

  it.each([
    ['scope', true],
    ['not-found', true],
    ['codec-unsupported', true],
    ['battery-asleep', false],
  ] as const)('not "%s": it says so and stops', async (reason, isFinal) => {
    const view = rig({ onOpen: refuses(reason) })
    view.session.start()
    await flush(120_000)
    expect(view.opens()).toHaveLength(1)
    expect(view.events.trouble).not.toHaveBeenCalled()
    expect(view.events.handOver).not.toHaveBeenCalled()
    expect(said(view).at(-1)).toEqual({ state: 'error', reason, isFinal })
  })

  it('nor a person without the right to a ticket', async () => {
    const view = rig({ mint: async () => ({ ok: false, why: 'forbidden', detail: 'x' }) })
    view.session.start()
    await flush(120_000)
    expect(said(view).at(-1)).toEqual({ state: 'error', reason: 'scope', isFinal: true })
    expect(view.events.trouble).not.toHaveBeenCalled()
  })

  it('of a lost connection: one new one for all the views on it', async () => {
    const view = rig()
    view.session.start()
    await view.drawn()
    const others = [view.make(), view.make()]
    for (const other of others) other.start()
    await flush()
    expect(view.openStreams()).toHaveLength(3)
    for (const sockets of [2, 3, 4]) {
      view.hub.last().drop(1006)
      await flush(2_000)
      expect(view.hub.sockets).toHaveLength(sockets)
      expect(view.openStreams()).toHaveLength(3)
    }
    expect(new Set(reasons(view))).toEqual(new Set(['connection-lost']))
    expect(view.events.handOver).not.toHaveBeenCalled()
  })
})
