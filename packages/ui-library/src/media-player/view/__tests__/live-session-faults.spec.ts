/** What a view does when something lets it down: it ends on the other transport, or it goes on. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FakeSocket } from '../../connection/__tests__/fake-hub'
import { HubLink } from '../../connection'
import { DecoderAnswers } from '../../sink'
import { LiveSession } from '../live-session'
import {
  accepts,
  delivers,
  flush,
  HUB,
  type Open,
  type Rig,
  rig,
  type RigOptions,
} from './view-rig'

/** The watchdog of the WebRTC view: a frozen picture is never left alone for longer. */
const WATCHDOG_MS = 10_000
const OTHER = 'https://other.example'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const profiles = (view: Rig): readonly string[] => view.opens().map(({ profile }) => profile)
const fallbacks = (view: Rig): readonly unknown[] =>
  view.events.fallback.mock.calls.map(([reason, detail]) => [reason, detail])

async function shown(options: RigOptions = {}): Promise<Rig> {
  const view = rig(options)
  view.session.start()
  await view.drawn()
  return view
}

/** The camera delivers, and each picture is drawn. */
async function plays(view: Rig, stream: number, ms: number, from = 120): Promise<void> {
  for (let at = 0; at < ms; at += 100) {
    view.hub.last().picture(stream, from + at)
    await flush(100)
    view.screen.draw()
  }
}

describe('a picture that is frozen', () => {
  it('opens the stream again once, then goes to WebRTC, before the old watchdog would act', async () => {
    const view = await shown({
      onOpen: (open, socket) => {
        accepts(open, socket)
        if (open.stream === 1) delivers(socket, 1)
      },
    })
    await flush(3_000)
    expect(view.opens()).toHaveLength(1)
    await flush(WATCHDOG_MS - 3_000)
    expect(view.opens().map(({ start }) => 'intent' in start && start.intent)).toEqual([
      'play',
      'glance',
    ])
    expect(view.events.fallback).toHaveBeenCalledTimes(1)
    expect(view.openStreams()).toEqual([])
  })

  it('is not opened a second time when it froze again', async () => {
    const view = await shown()
    await flush(4_500)
    expect(view.opens()).toHaveLength(2)
    await view.drawn()
    expect(view.events.fallback).not.toHaveBeenCalled()
    await flush(5_000)
    expect(view.opens()).toHaveLength(2)
    expect(fallbacks(view)).toEqual([['stalls', 'frozen']])
  })

  it('that moves again after the stream was opened again stays here', async () => {
    const view = await shown()
    await flush(4_500)
    await view.drawn()
    await plays(view, 2, 20_000)
    expect(view.opens()).toHaveLength(2)
    expect(view.events.fallback).not.toHaveBeenCalled()
    expect(view.events.state).toHaveBeenLastCalledWith({ state: 'playing' })
  })

  it('goes to WebRTC in time also when the hub accepts late and then sends nothing', async () => {
    const view = await shown({
      onOpen: (open, socket) => {
        if (open.stream > 1) return void setTimeout(() => accepts(open, socket), 4_000)
        accepts(open, socket)
        delivers(socket, 1)
      },
    })
    await flush(WATCHDOG_MS)
    expect(fallbacks(view)).toEqual([['stalls', 'frozen']])
  })

  it('on a line that is dead: another connection is tried, then WebRTC', async () => {
    let isUp = true
    const view = await shown({ answers: () => isUp })
    isUp = false
    await flush(WATCHDOG_MS)
    expect(view.hub.sockets).toHaveLength(2)
    expect(fallbacks(view)).toEqual([['no-connection', 'late']])
  })

  it('after a climb: the step back is the one new stream it gets', async () => {
    const view = await shown({
      quality: 'auto',
      mbps: 60,
      onOpen: (open, socket) => {
        accepts(open, socket)
        if (open.stream < 3) delivers(socket, open.stream)
      },
    })
    await view.drawn()
    expect(view.openStreams()).toEqual([2])
    await flush(WATCHDOG_MS)
    expect(profiles(view)).toEqual(['low', 'high', 'low'])
    expect(view.events.fallback).toHaveBeenCalledTimes(1)
  })

  it('while the page is away nothing is opened and nothing is given up', async () => {
    const view = await shown()
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
    view.session.hidden()
    await flush(120_000)
    expect(view.opens()).toHaveLength(1)
    expect(view.events.fallback).not.toHaveBeenCalled()
    vi.restoreAllMocks()
  })

  it.each(['waking', 'converting'] as const)('while the hub says "%s" it waits', async (state) => {
    const view = await shown({
      onOpen: (open, socket) => {
        if (open.stream === 1) {
          accepts(open, socket)
          return delivers(socket, 1)
        }
        socket.say({ t: 'state', stream: open.stream, state })
        setTimeout(() => {
          accepts(open, socket)
          delivers(socket, open.stream)
        }, 20_000)
      },
    })
    await flush(20_000)
    expect(view.events.fallback).not.toHaveBeenCalled()
    await flush(4_500)
    await view.drawn()
    await plays(view, 2, 3_000)
    expect(view.events.fallback).not.toHaveBeenCalled()
    expect(view.opens()).toHaveLength(2)
  })

  it('of a camera the hub lost: it is waited for, not given up', async () => {
    const lost = ({ stream }: Open, socket: FakeSocket): void =>
      socket.say({ t: 'ended', stream, reason: 'source-lost', fallback: false })
    const view = await shown({
      onOpen: (open, socket) => {
        accepts(open, socket)
        if (open.stream === 1) delivers(socket, 1)
        else lost(open, socket)
      },
    })
    view.hub.last().say({ t: 'ended', stream: 1, reason: 'source-lost', fallback: false })
    await flush(40_000)
    expect(view.opens().length).toBeGreaterThan(4)
    expect(view.events.fallback).not.toHaveBeenCalled()
  })

  it('a person who asks again gets the time of a new view', async () => {
    const view = await shown({
      onOpen: (open, socket) => {
        accepts(open, socket)
        if (open.stream === 1) return delivers(socket, 1)
        if (open.stream === 3) setTimeout(() => delivers(socket, 3), 3_000)
      },
    })
    await flush(8_000)
    view.session.reconnect()
    await flush(3_000)
    await view.drawn()
    expect(view.events.fallback).not.toHaveBeenCalled()
  })
})

describe('what a failure says of the codec', () => {
  const codec = 'avc1.64000b'
  async function withAnswers(options: RigOptions = {}) {
    const view = rig(options)
    const answers = new DecoderAnswers(() => true)
    answers.ask(codec)
    const session = new LiveSession({
      link: view.link,
      video: view.screen.video,
      camera: 615,
      quality: 'low',
      mediaSource: view.screen.choice,
      answers,
      measureLink: view.measureLink,
      surfacePx: () => 1_179,
      events: view.events,
    })
    session.start()
    await view.drawn()
    return { view, answers }
  }
  const breaks = (view: Rig, code: number): void => {
    Object.defineProperty(view.screen.video, 'error', { value: { code }, configurable: true })
    view.screen.video.dispatchEvent(new Event('error'))
  }

  it.each<[string, (view: Rig) => void]>([
    [
      'a full buffer',
      (view) => {
        const { buffer } = view.screen.source()
        if (buffer !== null) buffer.fullOnce = true
        view.hub.last().picture(1, 500)
      },
    ],
    ['a refused append', (view) => view.screen.source().buffer?.dispatchEvent(new Event('error'))],
    ['a source that is gone', (view) => breaks(view, 4)],
  ])('nothing after %s: WebRTC for this view, and the next camera is asked as before', async (_name, fails) => {
    const { view, answers } = await withAnswers()
    fails(view)
    await flush(10)
    expect(view.events.fallback.mock.calls.map(([reason]) => reason)).toEqual(['buffer-error'])
    expect(answers.accept).toEqual({ yes: [codec], no: [] })
  })

  it('that it cannot be played after a decode error', async () => {
    const { view, answers } = await withAnswers()
    breaks(view, 3)
    expect(fallbacks(view)).toEqual([['buffer-error', 'media 3']])
    expect(answers.accept).toEqual({ yes: [], no: [codec] })
  })

  it('and a hub without another stream sends that camera to WebRTC, not to an error', async () => {
    const answers = new DecoderAnswers(() => true)
    const refuses = rig({
      onOpen: ({ stream }, socket) =>
        socket.say({
          t: 'refused',
          stream,
          command: 'open',
          reason: 'codec-unsupported',
          fallback: false,
          codec,
        }),
    })
    const open = async (): Promise<void> => {
      new LiveSession({
        link: refuses.link,
        video: refuses.screen.video,
        camera: 616,
        quality: 'low',
        mediaSource: refuses.screen.choice,
        answers,
        measureLink: refuses.measureLink,
        surfacePx: () => 1_179,
        events: refuses.events,
      }).start()
      await flush()
    }
    // The device itself says no: the other transport would say the same.
    await open()
    expect(refuses.events.fallback).not.toHaveBeenCalled()
    expect(refuses.events.state).toHaveBeenLastCalledWith({
      state: 'error',
      reason: 'codec-unsupported',
    })
    answers.failed(codec)
    await open()
    expect(fallbacks(refuses)).toEqual([['hub-asked', 'codec-unsupported']])
  })
})

describe('a hub that is busy', () => {
  const busy = ({ stream }: Open, socket: FakeSocket): void =>
    socket.say({ t: 'refused', stream, command: 'open', reason: 'busy', fallback: false })

  it('sends the view to WebRTC, never to an error', async () => {
    const view = rig({ onOpen: busy })
    view.session.start()
    await flush()
    expect(fallbacks(view)).toEqual([['hub-asked', 'busy']])
    expect(view.events.state.mock.calls.map(([{ state }]) => state)).toEqual(['connecting'])
  })

  it('leaves "Automatic" on the picture it has', async () => {
    const view = await shown({
      quality: 'auto',
      mbps: 60,
      onOpen: (open, socket) => {
        if (open.profile !== 'low') return busy(open, socket)
        accepts(open, socket)
        delivers(socket, open.stream)
      },
    })
    expect(view.events.climbed.mock.calls[0]?.[0]).toMatchObject({
      outcome: 'did-not-start',
      detail: 'busy',
    })
    expect(view.events.fallback).not.toHaveBeenCalled()
  })
})

describe('"Automatic" chosen on a large picture', () => {
  it.each([8, 1])('goes to the small one over a slow link (%s streams)', async (streams) => {
    const view = await shown({ quality: 'high', mbps: 0.5, streams })
    view.session.setQuality('auto')
    await flush()
    await view.drawn()
    expect(profiles(view)).toEqual(['high', 'low'])
    expect(view.openStreams()).toEqual([2])
    expect(view.events.climbed.mock.calls.map(([{ outcome }]) => outcome)).toEqual(['down'])
    // It is where a step back would go: nothing is opened for a short stall.
    await flush(2_000)
    expect(profiles(view)).toEqual(['high', 'low'])
    expect(view.events.fallback).not.toHaveBeenCalled()
  })

  it('does not ask twice for a small picture the hub replaces with another', async () => {
    const view = await shown({
      quality: 'auto',
      mbps: 0.5,
      onOpen: (open, socket) => {
        accepts(open, socket, { served: 'mid', codecPath: 'lower-stream' })
        delivers(socket, open.stream)
      },
    })
    expect(view.opens()).toHaveLength(1)
    expect(view.events.climbed.mock.calls[0]?.[0]).toMatchObject({ detail: 'nothing-better' })
  })

  it('stays when the link could not be measured', async () => {
    const view = await shown({ quality: 'high' })
    view.session.setQuality('auto')
    await flush()
    expect(profiles(view)).toEqual(['high'])
  })
})

describe('another address', () => {
  it('leaves no socket behind when it changes while the camera is waited for', async () => {
    const view = await shown()
    view.hub.last().say({ t: 'ended', stream: 1, reason: 'source-lost', fallback: false })
    await flush(100)
    view.link.moveTo(OTHER)
    await flush()
    expect(view.hub.sockets).toHaveLength(2)
    expect(view.hub.sockets[0]?.closedWith).toBe(1000)
  })

  it('while the ticket is on its way: a new one, no fallback', async () => {
    const view = rig({
      mint: () => new Promise((done) => setTimeout(() => done({ ok: true, ticket: 't' }), 200)),
    })
    view.session.start()
    await flush(50)
    view.link.moveTo(OTHER)
    await flush(400)
    await view.drawn()
    expect(view.hub.sockets).toHaveLength(1)
    expect(view.events.fallback).not.toHaveBeenCalled()
    expect(view.events.drawn).toHaveBeenCalledTimes(1)
  })

  it('while the link is measured: "Automatic" measures again and climbs', async () => {
    const answers: ((mbps: number) => void)[] = []
    const view = rig({ quality: 'auto' })
    view.measureLink.mockImplementation(() => new Promise((done) => answers.push(done)))
    view.session.start()
    await view.drawn()
    view.link.moveTo(OTHER)
    await flush()
    await view.drawn()
    answers[0]?.(50)
    await flush()
    answers[1]?.(50)
    await flush()
    expect(profiles(view)).toEqual(['low', 'low', 'high'])
  })

  it('while the larger picture is being opened: it is opened there', async () => {
    const view = rig({
      quality: 'auto',
      mbps: 60,
      onOpen: (open, socket) => {
        accepts(open, socket)
        if (open.profile === 'low' || view.hub.sockets.length > 1) delivers(socket, open.stream)
      },
    })
    view.session.start()
    await view.drawn()
    expect(profiles(view)).toEqual(['low', 'high'])
    view.link.moveTo(OTHER)
    await flush()
    await view.drawn()
    await view.drawn()
    expect(profiles(view)).toEqual(['low', 'high', 'low', 'high'])
    expect(view.openStreams()).toEqual([2])
  })

  it('that has no picture: the one that is shown goes on', async () => {
    let delivering: FakeSocket | null = null
    const view = await shown({
      onOpen: (open, socket) => {
        accepts(open, socket)
        delivering ??= socket
        if (socket === delivering) delivers(socket, open.stream)
      },
    })
    view.link.moveTo(OTHER)
    await flush()
    expect(view.openStreams()).toHaveLength(2)
    const [old] = view.hub.sockets
    for (let at = 120; at < 6_000; at += 100) {
      old?.picture(1, at)
      await flush(100)
      view.screen.draw()
    }
    expect(view.hub.last().said('close')).toHaveLength(1)
    expect(view.openStreams()).toEqual([1])
    expect(view.events.fallback).not.toHaveBeenCalled()
    expect(view.events.state).toHaveBeenLastCalledWith({ state: 'playing' })
  })
})

describe('what is left behind', () => {
  it('no second picture when a person asks again while the camera is waited for', async () => {
    const view = await shown()
    view.hub.last().say({ t: 'ended', stream: 1, reason: 'source-lost', fallback: false })
    await flush(500)
    view.session.reconnect()
    await view.drawn()
    expect(view.opens()).toHaveLength(2)
    await plays(view, 2, 2_000)
    expect(view.opens()).toHaveLength(2)
  })

  it('no stream when the view is closed while it is being opened', async () => {
    const view = rig()
    view.session.start()
    view.session.close()
    await flush(1_000)
    expect(view.opens()).toEqual([])
    expect(view.events.drawn).not.toHaveBeenCalled()
  })

  it('no timer of a closed view', async () => {
    const view = await shown()
    view.hub.last().say({ t: 'ended', stream: 1, reason: 'source-lost', fallback: false })
    view.session.close()
    view.link.close()
    expect(vi.getTimerCount()).toBe(0)
    await flush(60_000)
    expect(view.hub.sockets).toHaveLength(1)
  })

  it('no doubt about a connection it no longer uses', async () => {
    const view = rig()
    view.link.warmUp()
    await flush()
    const before = vi.getTimerCount()
    view.session.start()
    await flush()
    view.session.close()
    expect(vi.getTimerCount()).toBe(before)
  })

  it('no fallback, and no attempt, of a page that is away', async () => {
    const view = rig({ answers: () => false })
    view.session.start()
    view.session.hidden()
    await flush(60_000)
    expect(view.events.fallback).not.toHaveBeenCalled()
  })
})

describe('a socket that cannot be made', () => {
  it('sends the view to WebRTC at once', async () => {
    const view = rig()
    const link = new HubLink(
      {
        mintTicket: async () => ({ ok: true, ticket: 't' }),
        dialerOf: () => () => {
          throw new DOMException('no', 'SecurityError')
        },
      },
      HUB,
    )
    const { events, screen, measureLink } = view
    const session = new LiveSession({
      link,
      video: screen.video,
      camera: 615,
      quality: 'low',
      mediaSource: screen.choice,
      measureLink,
      surfacePx: () => 1_179,
      events,
    })
    session.start()
    await flush()
    expect(events.fallback.mock.calls.map(([reason]) => reason)).toEqual(['no-connection'])
  })
})

describe('a camera that sleeps on its battery, on a hub 400 ms away', () => {
  const FAR = 400
  const intentOf = ({ start }: Open): string | null => ('intent' in start ? start.intent : null)
  const intents = (view: Rig): readonly unknown[] => view.opens().map(intentOf)
  const refusesAsleep = ({ stream }: Open, socket: FakeSocket): void =>
    socket.say({ t: 'refused', stream, command: 'open', reason: 'battery-asleep', fallback: false })
  /** Only a person wakes it. */
  const asleep = (open: Open, socket: FakeSocket): void => {
    if (intentOf(open) === 'glance') return refusesAsleep(open, socket)
    socket.say({ t: 'state', stream: open.stream, state: 'waking' })
    setTimeout(() => {
      accepts(open, socket)
      delivers(socket, open.stream)
    }, 3_000)
  }
  const states = (view: Rig): readonly string[] =>
    view.events.state.mock.calls.map(([{ state }]) => state)
  async function wokenUp(view: Rig): Promise<void> {
    await flush(5 * FAR + 3_000)
    await view.drawn()
    expect(states(view)).not.toContain('error')
    expect(view.events.fallback).not.toHaveBeenCalled()
    expect(view.events.state).toHaveBeenLastCalledWith({ state: 'playing' })
  }

  it('is woken for the person who tapped, also when the connection broke before the picture', async () => {
    const view = rig({ roundTripMs: FAR, onOpen: asleep })
    view.session.start()
    await flush(FAR + 100)
    expect(intents(view)).toEqual(['play'])
    view.hub.last().drop(1006)
    await wokenUp(view)
    expect(intents(view)).toEqual(['play', 'play'])
  })

  it('and when the page was away meanwhile', async () => {
    const view = rig({ roundTripMs: FAR, onOpen: asleep })
    view.session.start()
    await flush(FAR + 100)
    view.session.hidden()
    view.hub.last().drop(1006)
    await flush(5_000)
    view.session.visible()
    await wokenUp(view)
    expect(intents(view)).toEqual(['play', 'play'])
  })

  it('and when the person asked again for a picture that was there before', async () => {
    const view = rig({ roundTripMs: FAR, onOpen: asleep })
    view.session.start()
    await wokenUp(view)
    view.session.reconnect()
    await flush(100)
    view.hub.last().drop(1006)
    await wokenUp(view)
    expect(intents(view)).toEqual(['play', 'play', 'play'])
  })

  it('is not woken by a connection that broke under its picture', async () => {
    const view = rig({ roundTripMs: FAR, onOpen: asleep })
    view.session.start()
    await wokenUp(view)
    view.hub.last().drop(1006)
    await flush(4 * FAR)
    expect(intents(view)).toEqual(['play', 'glance'])
    expect(view.events.state).toHaveBeenLastCalledWith({ state: 'error', reason: 'battery-asleep' })
    expect(view.events.fallback).not.toHaveBeenCalled()
  })

  it('goes to WebRTC when it fell asleep under a picture that froze', async () => {
    const view = rig({ roundTripMs: FAR, onOpen: asleep })
    view.session.start()
    await wokenUp(view)
    await flush(WATCHDOG_MS)
    expect(intents(view)).toEqual(['play', 'glance'])
    expect(fallbacks(view)).toEqual([['stalls', 'battery-asleep']])
    expect(states(view)).not.toContain('error')
  })

  it('goes there also when the connection breaks on the step back from a larger picture', async () => {
    let awakeOn: FakeSocket | null = null
    const view = await shown({
      quality: 'auto',
      mbps: 60,
      onOpen: (open, socket) => {
        awakeOn ??= socket
        if (socket !== awakeOn) return refusesAsleep(open, socket)
        if (open.stream === 3) return socket.drop(1006)
        accepts(open, socket)
        delivers(socket, open.stream)
      },
    })
    await view.drawn()
    expect(view.openStreams()).toEqual([2])
    await flush(WATCHDOG_MS)
    expect(profiles(view)).toEqual(['low', 'high', 'low', 'low'])
    expect(fallbacks(view)).toEqual([['stalls', 'battery-asleep']])
    expect(states(view)).not.toContain('error')
  })
})

describe('a warm connection to a hub that is far away', () => {
  it.each([200, 400, 700])('is kept for a tap: %s ms', async (roundTripMs) => {
    const view = rig({ roundTripMs })
    view.link.warmUp()
    // Also right after it was made, when the way there was not measured yet.
    for (const waitMs of [roundTripMs + 1, 5_000]) {
      await flush(waitMs)
      const session = view.make()
      session.start()
      await flush(2_000)
      session.close()
    }
    expect(view.hub.sockets).toHaveLength(1)
    expect(view.opens()).toHaveLength(2)
  })
})
