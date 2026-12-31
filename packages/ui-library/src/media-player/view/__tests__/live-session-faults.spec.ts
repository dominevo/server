/** What a view does when something lets it down: it stays, and gets its picture back. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FakeSocket } from '../../connection/__tests__/fake-hub'
import { DecoderAnswers } from '../../sink'
import { LiveSession } from '../live-session'
import { accepts, delivers, flush, type Open, type Rig, rig, type RigOptions } from './view-rig'

const OTHER = 'https://other.example'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const profiles = (view: Rig): readonly string[] => view.opens().map(({ profile }) => profile)
const troubles = (view: Rig): readonly unknown[] =>
  view.events.trouble.mock.calls.map(([{ reason, detail }]) => [reason, detail])
const lastState = (view: Rig): unknown => view.events.state.mock.calls.at(-1)?.[0]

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
  it('opens the stream again, and again when that brings nothing', async () => {
    const view = await shown({
      onOpen: (open, socket) => {
        accepts(open, socket)
        if (open.stream === 1) delivers(socket, 1)
      },
    })
    await flush(3_000)
    expect(view.opens()).toHaveLength(1)
    await flush(1_500)
    expect(view.opens()).toHaveLength(2)
    await flush(20_000)
    expect(troubles(view)).toEqual([
      ['frozen', null],
      ['no-picture', 'no picture'],
      ['no-picture', 'no picture'],
      ['no-picture', 'no picture'],
    ])
    expect(view.events.handOver).not.toHaveBeenCalled()
    // The last picture is still there.
    expect(view.screen.video.srcObject).not.toBeNull()
  })

  it('that freezes again and again is opened ever more slowly', async () => {
    const view = await shown()
    let seen = view.opens().length
    for (let at = 0; at < 60_000; at += 100) {
      await flush(100)
      if (view.opens().length === seen) continue
      seen = view.opens().length
      view.screen.draw()
    }
    const pauses = view.events.trouble.mock.calls.map(([{ againInMs }]) => againInMs)
    expect(pauses.slice(0, 5)).toEqual([0, 1_000, 2_000, 4_000, 8_000])
    expect(pauses.length).toBeLessThan(8)
    expect(view.events.handOver).not.toHaveBeenCalled()
  })

  it('that moves again after the stream was opened again goes on', async () => {
    const view = await shown()
    await flush(4_500)
    await view.drawn()
    await plays(view, 2, 20_000)
    expect(view.opens()).toHaveLength(2)
    expect(lastState(view)).toEqual({ state: 'playing' })
  })

  it('on a line that is dead: another connection is made, as soon as there is one', async () => {
    let isUp = true
    const view = await shown({ answers: () => isUp })
    isUp = false
    await flush(20_000)
    expect(lastState(view)).toMatchObject({ state: 'trying-again', reason: 'no-connection' })
    isUp = true
    view.session.tryNow()
    await view.drawn()
    expect(lastState(view)).toEqual({ state: 'playing' })
    expect(view.events.handOver).not.toHaveBeenCalled()
  })

  it('after a climb: a step back without a picture is tried again, small', async () => {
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
    await flush(10_000)
    expect(profiles(view)).toEqual(['low', 'high', 'low', 'low'])
    expect(troubles(view)).toEqual([['no-picture', 'step back: no picture']])
  })

  it('while the page is away nothing is opened and nothing is given up', async () => {
    const view = await shown()
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
    view.session.hidden()
    await flush(120_000)
    expect(view.opens()).toHaveLength(1)
    expect(view.events.handOver).not.toHaveBeenCalled()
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
    expect(view.events.handOver).not.toHaveBeenCalled()
    await flush(4_500)
    await view.drawn()
    await plays(view, 2, 3_000)
    expect(view.events.handOver).not.toHaveBeenCalled()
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
    expect(view.events.handOver).not.toHaveBeenCalled()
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
    expect(lastState(view)).toEqual({ state: 'playing' })
    expect(view.opens()).toHaveLength(3)
  })
})

describe('what a failure says of the codec', () => {
  const codec = 'avc1.64000b'
  async function withAnswers(options: RigOptions = {}, picture: 'drawn' | 'undrawn' = 'drawn') {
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
      viewSize: () => null,
      events: view.events,
    })
    session.start()
    if (picture === 'drawn') await view.drawn()
    else await flush()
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
  ])('nothing after %s: a new player in the same element, and the hub is asked as before', async (_name, fails) => {
    const { view, answers } = await withAnswers()
    fails(view)
    await flush(10)
    expect(view.events.trouble.mock.calls.map(([{ reason }]) => reason)).toEqual(['buffer-error'])
    expect(view.events.blanked).toHaveBeenCalledTimes(1)
    await view.drawn()
    expect(lastState(view)).toEqual({ state: 'playing' })
    expect(view.opens().map(({ accept }) => accept)).toEqual([
      { yes: [codec], no: [] },
      { yes: [codec], no: [] },
    ])
    expect(answers.accept).toEqual({ yes: [codec], no: [] })
  })

  it('and that it is trying again, when each new player draws one picture and fails', async () => {
    const { view } = await withAnswers()
    breaks(view, 4)
    await flush(10)
    await view.drawn()
    expect(lastState(view)).toEqual({ state: 'playing' })
    breaks(view, 4)
    expect(lastState(view)).toMatchObject({ state: 'trying-again', reason: 'buffer-error' })
    view.session.close()
  })

  it('nothing yet after a failure that follows a steady stretch of picture', async () => {
    const { view } = await withAnswers()
    breaks(view, 4)
    await flush(10)
    await view.drawn()
    for (let passed = 0; passed < 40; passed += 1) {
      view.hub.last().picture(1, 200 + passed * 40)
      await flush(1_000)
      view.screen.draw(view.screen.source().buffer?.buffered.end(0))
    }
    breaks(view, 4)
    expect(lastState(view)).not.toMatchObject({ state: 'trying-again' })
    view.session.close()
  })

  it('one failure for each pause, from an element that fails every time', async () => {
    const view = rig()
    const given = Object.getOwnPropertyDescriptor(view.screen.video, 'srcObject')
    Object.defineProperty(view.screen.video, 'srcObject', {
      ...given,
      set: (value: unknown) => {
        given?.set?.(value)
        if (value !== null) setTimeout(() => breaks(view, 4), 1)
      },
    })
    view.session.start()
    await flush(60_000)
    expect(new Set(troubles(view).map(String))).toEqual(new Set(['buffer-error,media 4']))
    expect(troubles(view).length).toBeGreaterThan(1)
    expect(troubles(view).length).toBeLessThan(12)
    expect(view.events.handOver).not.toHaveBeenCalled()
    view.session.close()
  })

  it('that it cannot be played after a decode error, when it never gave a picture here', async () => {
    const { view, answers } = await withAnswers({}, 'undrawn')
    breaks(view, 3)
    expect(troubles(view)).toEqual([['buffer-error', 'media 3']])
    expect(answers.accept).toEqual({ yes: [], no: [codec] })
    // The hub is asked for something else.
    await flush()
    expect(view.opens().at(-1)?.accept).toEqual({ yes: [], no: [codec] })
  })

  it('nothing after a decode error of a codec that had given a picture', async () => {
    const { view, answers } = await withAnswers()
    breaks(view, 3)
    expect(troubles(view)).toEqual([['buffer-error', 'media 3']])
    expect(answers.accept).toEqual({ yes: [codec], no: [] })
    await flush()
    expect(view.opens().at(-1)?.accept).toEqual({ yes: [codec], no: [] })
  })

  it('that it cannot be played when it breaks again before another picture: no endless retry', async () => {
    const { view, answers } = await withAnswers()
    breaks(view, 3)
    await flush(10)
    breaks(view, 3)
    expect(answers.accept).toEqual({ yes: [], no: [codec] })
  })

  it('that another codec cannot be played, when only the one before it gave pictures', async () => {
    const { view, answers } = await withAnswers()
    const other = 'avc1.640033'
    view.hub.last().config(1, other, 2)
    view.hub.last().picture(1, 200, { keyframe: true })
    await flush()
    // The picture on the screen is still one of the first codec.
    view.screen.draw()
    breaks(view, 3)
    expect(answers.accept).toEqual({ yes: [codec], no: [other] })
  })

  it('nothing after a decode error of a codec that had played after another one', async () => {
    const { view, answers } = await withAnswers()
    const other = 'avc1.640033'
    answers.ask(other)
    view.hub.last().config(1, other, 2)
    view.hub.last().picture(1, 200, { keyframe: true })
    await flush()
    view.screen.draw(view.screen.source().buffer?.buffered.end(0))
    breaks(view, 3)
    expect(answers.accept.no).toEqual([])
  })

  it('and a hub without another stream: what broke is tried again, what the device refuses is not', async () => {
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
        viewSize: () => null,
        events: refuses.events,
      }).start()
      await flush()
    }
    // The device itself says no.
    await open()
    expect(refuses.events.state).toHaveBeenLastCalledWith({
      state: 'error',
      reason: 'codec-unsupported',
      isFinal: true,
    })
    expect(refuses.events.trouble).not.toHaveBeenCalled()
    answers.failed(codec)
    await open()
    expect(troubles(refuses)).toEqual([['buffer-error', 'codec-unsupported']])
    expect(refuses.opens().at(-1)?.accept).toEqual({ yes: [], no: [] })
  })
})

describe('a hub that asks again about a codec that broke here', () => {
  const codec = 'avc1.64000b'

  it('gets it tried again, once it has asked its last', async () => {
    const answers = new DecoderAnswers(() => true)
    answers.failed(codec)
    const view = rig({
      onOpen: ({ stream }, socket) =>
        socket.say({
          t: 'refused',
          stream,
          command: 'open',
          reason: 'codec-unasked',
          fallback: false,
          codec,
        }),
    })
    new LiveSession({
      link: view.link,
      video: view.screen.video,
      camera: 616,
      quality: 'low',
      mediaSource: view.screen.choice,
      answers,
      measureLink: view.measureLink,
      surfacePx: () => 1_179,
      viewSize: () => null,
      events: view.events,
    }).start()
    await flush()
    expect(view.opens()[1]?.accept).toEqual({ yes: [], no: [codec] })
    expect(troubles(view)[0]).toEqual(['buffer-error', 'codec-unasked'])
    expect(answers.accept.no).toEqual([])
  })
})

describe('a hub that is busy', () => {
  const busy = ({ stream }: Open, socket: FakeSocket): void =>
    socket.say({ t: 'refused', stream, command: 'open', reason: 'busy', fallback: false })

  it('says so at once, and is asked again slowly', async () => {
    const view = rig({ onOpen: busy })
    view.session.start()
    await flush()
    expect(lastState(view)).toEqual({ state: 'trying-again', reason: 'busy', isLong: false })
    await flush(29_000)
    expect(view.opens()).toHaveLength(3)
    expect(view.events.handOver).not.toHaveBeenCalled()
  })

  it('keeps the picture when another quality is refused, and asks for it again', async () => {
    let isBusy = true
    const view = await shown({
      onOpen: (open, socket) => {
        if (open.profile !== 'low' && isBusy) return busy(open, socket)
        accepts(open, socket)
        delivers(socket, open.stream)
      },
    })
    view.session.setQuality('high')
    await flush()
    expect(lastState(view)).toEqual({ state: 'playing' })
    expect(view.openStreams()).toEqual([1])
    isBusy = false
    await plays(view, 1, 10_100)
    await view.drawn()
    expect(profiles(view)).toEqual(['low', 'high', 'high'])
    expect(view.openStreams()).toEqual([3])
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
    expect(view.events.handOver).not.toHaveBeenCalled()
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
    expect(view.events.handOver).not.toHaveBeenCalled()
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

  it('while the ticket is on its way: a new one, no failure', async () => {
    const view = rig({
      mint: () => new Promise((done) => setTimeout(() => done({ ok: true, ticket: 't' }), 200)),
    })
    view.session.start()
    await flush(50)
    view.link.moveTo(OTHER)
    await flush(400)
    await view.drawn()
    expect(view.hub.sockets).toHaveLength(1)
    expect(view.events.trouble).not.toHaveBeenCalled()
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
    expect(view.events.handOver).not.toHaveBeenCalled()
    expect(view.events.state).toHaveBeenLastCalledWith({ state: 'playing' })
  })
})

describe('what is left behind', () => {
  it('no second picture when a person asks again while the camera is waited for', async () => {
    const view = await shown({
      onOpen: (open, socket) => {
        accepts(open, socket)
        if (open.stream !== 2) return delivers(socket, open.stream)
        socket.say({ t: 'ended', stream: 2, reason: 'source-lost', fallback: false })
      },
    })
    view.hub.last().say({ t: 'ended', stream: 1, reason: 'source-lost', fallback: false })
    await flush(500)
    view.session.reconnect()
    await view.drawn()
    expect(view.opens()).toHaveLength(3)
    await plays(view, 3, 2_000)
    expect(view.opens()).toHaveLength(3)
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

  it('no failure, and no attempt, of a page that is away', async () => {
    const view = rig({ answers: () => false })
    view.session.start()
    view.session.hidden()
    await flush(60_000)
    expect(view.events.trouble).not.toHaveBeenCalled()
    expect(view.hub.sockets).toHaveLength(1)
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
