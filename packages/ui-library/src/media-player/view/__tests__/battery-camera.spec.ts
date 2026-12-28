/**
 * A camera that sleeps on its battery. One action of a person wakes it once at the most; whatever the
 * view does by itself never does.
 */
import type { MediaRefusalWord } from '@dominevo/types/media-protocol'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FakeSocket } from '../../connection/__tests__/fake-hub'
import { WAKE_MAX_MS } from '../wake-pass'
import { accepts, delivers, flush, type Open, type Rig, rig, type RigOptions } from './view-rig'

const FAR = 400
const WAKES_IN = 3_000
const TEN_MINUTES = 600_000

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

const intentOf = ({ start }: Open): string | null => ('intent' in start ? start.intent : null)
const intents = (view: Rig): readonly unknown[] => view.opens().map(intentOf)
const wakes = (view: Rig): number => intents(view).filter((intent) => intent === 'play').length
const lastState = (view: Rig): unknown => view.events.state.mock.calls.at(-1)?.[0]
const states = (view: Rig): readonly string[] =>
  view.events.state.mock.calls.map(([{ state }]) => state)
const refuses =
  (reason: MediaRefusalWord) =>
  ({ stream }: Open, socket: FakeSocket): void =>
    socket.say({ t: 'refused', stream, command: 'open', reason, fallback: false })
const ASLEEP = { state: 'error', reason: 'battery-asleep', isFinal: false }

const delivered = (open: Open, socket: FakeSocket): void => {
  accepts(open, socket)
  delivers(socket, open.stream)
}

/** Only `play` wakes it. It goes back to sleep after `awakeMs`, and then sends nothing more. */
function batteryCamera(awakeMs = 60_000) {
  let awakeFrom = Number.POSITIVE_INFINITY
  const isAwake = (): boolean => Date.now() >= awakeFrom && Date.now() < awakeFrom + awakeMs
  const onOpen = (open: Open, socket: FakeSocket): void => {
    const gives = (): void => delivered(open, socket)
    if (isAwake()) return gives()
    if (intentOf(open) === 'glance') return refuses('battery-asleep')(open, socket)
    if (Date.now() >= awakeFrom + awakeMs || awakeFrom === Number.POSITIVE_INFINITY) {
      awakeFrom = Date.now() + WAKES_IN
    }
    socket.say({ t: 'state', stream: open.stream, state: 'waking' })
    setTimeout(gives, awakeFrom - Date.now())
  }
  return { onOpen, isAwake }
}

/** Every new picture is drawn. */
async function watched(view: Rig, ms: number): Promise<void> {
  let seen = -1
  for (let at = 0; at < ms; at += 100) {
    await flush(100)
    if (view.screen.source().buffer === null || view.opens().length === seen) continue
    view.screen.draw()
    if (lastState(view) !== undefined && states(view).at(-1) === 'playing') {
      seen = view.opens().length
    }
  }
}

async function opened(options: RigOptions): Promise<Rig> {
  const view = rig({ roundTripMs: FAR, ...options })
  view.session.start()
  await watched(view, 5 * FAR + WAKES_IN)
  return view
}

describe('is woken for a person', () => {
  it('who opens the view, once', async () => {
    const view = await opened(batteryCamera())
    expect(intents(view)).toEqual(['play'])
    expect(lastState(view)).toEqual({ state: 'playing' })
  })

  it('and its picture is waited for without waking it again when the connection breaks', async () => {
    const view = rig({ roundTripMs: FAR, ...batteryCamera() })
    view.session.start()
    await flush(2 * FAR + 100)
    expect(intents(view)).toEqual(['play'])
    expect(lastState(view)).toEqual({ state: 'connecting', waitingFor: 'waking' })
    view.hub.last().drop(1006)
    await watched(view, 5 * FAR + WAKES_IN + 2_000)
    expect(wakes(view)).toBe(1)
    expect(states(view)).not.toContain('error')
    expect(lastState(view)).toEqual({ state: 'playing' })
  })

  it('also when the connection breaks before the hub said a word', async () => {
    const view = rig({ roundTripMs: FAR, ...batteryCamera() })
    view.session.start()
    await flush(FAR + 100)
    view.hub.last().drop(1006)
    await watched(view, 5 * FAR + WAKES_IN + 2_000)
    // What the first one did is not known here: the second reaches a camera that wakes already.
    expect(intents(view)).toEqual(['play', 'play'])
    expect(lastState(view)).toEqual({ state: 'playing' })
  })

  it('also over a connection that was made before and is dead by now', async () => {
    let isUp = true
    const view = rig({ roundTripMs: FAR, ...batteryCamera(), answers: () => isUp })
    view.link.warmUp()
    await flush(5_000)
    isUp = false
    view.session.start()
    await flush(FAR * 2 + 100)
    isUp = true
    await watched(view, 5 * FAR + WAKES_IN)
    expect(wakes(view)).toBe(1)
    expect(view.hub.sockets).toHaveLength(2)
    expect(lastState(view)).toEqual({ state: 'playing' })
  })

  it('also over one that is alive', async () => {
    const view = rig({ roundTripMs: FAR, ...batteryCamera() })
    view.link.warmUp()
    await flush(5_000)
    view.session.start()
    await watched(view, 5 * FAR + WAKES_IN)
    expect(view.hub.sockets).toHaveLength(1)
    expect(wakes(view)).toBe(1)
    expect(states(view)).not.toContain('error')
    expect(lastState(view)).toEqual({ state: 'playing' })
  })

  it.each([
    'source-unavailable',
    'busy',
  ] as const)('whose opening the hub refused with "%s" before it woke anything', async (reason) => {
    const camera = batteryCamera()
    let isRefusing = true
    const view = rig({
      onOpen: (open, socket) =>
        isRefusing ? refuses(reason)(open, socket) : camera.onOpen(open, socket),
    })
    view.session.start()
    await flush(5_000)
    expect(JSON.stringify(view.events.state.mock.calls)).not.toContain('waking')
    isRefusing = false
    await watched(view, 40_000)
    expect(lastState(view)).toEqual({ state: 'playing' })
    await watched(view, TEN_MINUTES)
    expect(lastState(view)).toEqual(ASLEEP)
    // The camera was told to wake once.
    const [, ...after] = intents(view).slice(intents(view).lastIndexOf('play'))
    expect(new Set(after)).toEqual(new Set(['glance']))
  })

  it('and is not asked in a circle when it will not wake now', async () => {
    const view = rig({ onOpen: refuses('battery-asleep') })
    view.session.start()
    await flush(TEN_MINUTES)
    expect(view.opens()).toHaveLength(1)
    expect(lastState(view)).toEqual(ASLEEP)
  })

  it('who taps, once more for each tap', async () => {
    const view = await opened(batteryCamera(5_000))
    await flush(20_000)
    expect(lastState(view)).toEqual(ASLEEP)
    for (const taps of [2, 3]) {
      view.session.reconnect()
      await watched(view, 5 * FAR + WAKES_IN)
      expect(lastState(view)).toEqual({ state: 'playing' })
      await flush(20_000)
      expect(lastState(view)).toEqual(ASLEEP)
      expect(wakes(view)).toBe(taps)
    }
  })

  it('who chooses another quality of a camera that sleeps', async () => {
    const view = await opened(batteryCamera(5_000))
    await flush(20_000)
    view.session.setQuality('high')
    await watched(view, 5 * FAR + WAKES_IN)
    expect(wakes(view)).toBe(2)
    expect(lastState(view)).toEqual({ state: 'playing' })
  })
})

/** Every connection breaks as soon as the view asked for its stream: the hub never says a word. */
function breaksAtOnce(): { readonly view: Rig; readonly askedAt: number[] } {
  const askedAt: number[] = []
  const view = rig({
    onOpen: (open, socket) => {
      if (intentOf(open) === 'play') askedAt.push(Date.now())
      setTimeout(() => socket.drop(1006), 0)
    },
  })
  return { view, askedAt }
}

describe('is not woken', () => {
  it('any more a fixed time after the act, when the line breaks before the hub says a word', async () => {
    const { view, askedAt } = breaksAtOnce()
    const from = Date.now()
    view.session.start()
    await flush(TEN_MINUTES)
    expect(askedAt.length).toBeGreaterThan(1)
    expect(Math.max(...askedAt) - from).toBeLessThanOrEqual(WAKE_MAX_MS)
    expect(intents(view).at(-1)).toBe('glance')
    // Each new act starts it again, for as long.
    for (const act of [
      (): void => view.session.reconnect(),
      (): void => view.session.setQuality('high'),
    ]) {
      askedAt.length = 0
      const actedAt = Date.now()
      act()
      await flush(TEN_MINUTES)
      expect(askedAt.length).toBeGreaterThan(0)
      expect(Math.max(...askedAt) - actedAt).toBeLessThanOrEqual(WAKE_MAX_MS)
    }
  })

  it('by an opening or a choice that waited for a hidden page longer than that', async () => {
    const view = rig()
    view.session.hidden()
    view.session.start()
    await flush(WAKE_MAX_MS + 1_000)
    view.session.visible()
    await view.drawn()
    expect(intents(view)).toEqual(['glance'])
    view.session.hidden()
    view.session.setQuality('high')
    await flush(WAKE_MAX_MS + 1_000)
    view.session.visible()
    await view.drawn()
    expect(intents(view)).toEqual(['glance', 'glance'])
  })

  it('by a connection that breaks under its picture', async () => {
    const view = await opened(batteryCamera(2_000))
    await flush(2_000)
    view.hub.last().drop(1006)
    await flush(4 * FAR)
    expect(intents(view)).toEqual(['play', 'glance'])
    expect(lastState(view)).toEqual(ASLEEP)
    expect(view.events.handOver).not.toHaveBeenCalled()
  })

  it('by a picture that freezes, however often it comes back and freezes again', async () => {
    const camera = batteryCamera()
    // It delivers a moment for each stream, and stands still.
    const view = await opened(camera)
    await watched(view, 50_000)
    // Awake: it is opened again and again, and the picture is back each time.
    expect(view.opens().length).toBeGreaterThan(3)
    expect(camera.isAwake()).toBe(true)
    await watched(view, TEN_MINUTES)
    expect(wakes(view)).toBe(1)
    expect(lastState(view)).toEqual(ASLEEP)
  })

  it.each([
    'source-unavailable',
    'busy',
    'producer-failed',
  ] as const)('by ten minutes of "%s" after it was woken once', async (reason) => {
    let isFirst = true
    const view = rig({
      onOpen: (open, socket) => {
        if (isFirst) socket.say({ t: 'state', stream: open.stream, state: 'waking' })
        isFirst = false
        refuses(reason)(open, socket)
      },
    })
    view.session.start()
    await flush(TEN_MINUTES)
    expect(view.opens().length).toBeGreaterThan(10)
    expect(wakes(view)).toBe(1)
  })

  it('by a view that opens itself again', async () => {
    const view = rig({ ...batteryCamera(), isAsked: false })
    view.session.start()
    await flush(60_000)
    expect(intents(view)).toEqual(['glance'])
    expect(lastState(view)).toEqual(ASLEEP)
  })

  it('by an app that comes back, or a network that does', async () => {
    const view = await opened(batteryCamera(2_000))
    await flush(20_000)
    const before = wakes(view)
    view.session.reconnect(false)
    await flush(5_000)
    view.session.hidden()
    await flush(5_000)
    view.session.visible()
    view.session.tryNow()
    await flush(5_000)
    expect(wakes(view)).toBe(before)
    expect(lastState(view)).toEqual(ASLEEP)
  })

  it.each([
    ['first by a look, over a connection that was silent', false, ['glance', 'play']],
    ['by the person, whose wake was refused before it was used', true, ['play', 'play']],
  ])('twice for an old connection that does not know the camera: %s', async (_name, isHeard, expected) => {
    let isFirst = true
    const view = rig({
      onOpen: (open, socket) => {
        if (!isFirst) return delivered(open, socket)
        isFirst = false
        refuses('not-found')(open, socket)
      },
    })
    view.link.warmUp()
    await flush(40_000)
    if (isHeard) view.link.tryNow()
    await flush()
    view.session.start()
    await view.drawn()
    expect(intents(view)).toEqual(expected)
    expect(view.hub.sockets).toHaveLength(2)
    expect(lastState(view)).toEqual({ state: 'playing' })
  })

  it('a second time when it does not wake', async () => {
    const view = rig({
      onOpen: (open, socket) => {
        if (intentOf(open) === 'glance') return refuses('battery-asleep')(open, socket)
        socket.say({ t: 'state', stream: open.stream, state: 'waking' })
      },
    })
    view.session.start()
    await flush(180_000)
    expect(intents(view)).toEqual(['play', 'glance'])
    expect(lastState(view)).toEqual(ASLEEP)
    expect(states(view)).not.toContain('trying-again')
  })
})

it('a camera on the mains comes back by itself, also in a view nobody asked for', async () => {
  let isUp = false
  const view = rig({
    isAsked: false,
    onOpen: (open, socket) => {
      if (!isUp) return refuses('source-unavailable')(open, socket)
      delivered(open, socket)
    },
  })
  view.session.start()
  await flush(60_000)
  expect(lastState(view)).toMatchObject({ state: 'trying-again', reason: 'no-source' })
  isUp = true
  await watched(view, 30_500)
  expect(states(view)).toContain('playing')
  expect(wakes(view)).toBe(0)
})
