import { MEDIA_CHANNEL_OPEN_MAX_MS } from '@dominevo/types/media-protocol'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  type Acquired,
  HIDDEN_CLOSE_MS,
  HubLink,
  type HubLinkDeps,
  SWITCHED_OFF_LEAST_MS,
  type Ticket,
} from '../hub-link'
import { PAUSE_MAX_MS, RetryPace, STEADY_MS } from '../retry-pace'
import { type FakeHub, fakeHub } from './fake-hub'

const HUB = 'https://hub.example'
const flush = async (): Promise<void> => void (await vi.advanceTimersByTimeAsync(0))

function linkTo(
  hub: FakeHub,
  mint: HubLinkDeps['mintTicket'] = async () => ({ ok: true, ticket: 'one' }),
) {
  const mintTicket = vi.fn(mint)
  const dialerOf = vi.fn((hubUrl: string) => (hubUrl.startsWith('https:') ? hub.dial : null))
  return { link: new HubLink({ mintTicket, dialerOf, random: () => 0 }, HUB), mintTicket, dialerOf }
}

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

describe('the link to the hub', () => {
  it('asks for no ticket until somebody needs the connection, then shares one', async () => {
    const hub = fakeHub()
    const { link, mintTicket } = linkTo(hub)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(mintTicket).not.toHaveBeenCalled()
    const taken = await Promise.all([1, 2, 3, 4, 5].map(() => link.acquire()))
    expect(new Set(taken.map((one) => one.ok && one.connection)).size).toBe(1)
    expect(mintTicket).toHaveBeenCalledExactlyOnceWith('open')
    expect(hub.sockets).toHaveLength(1)
  })

  it('says whether the connection was there before it was asked for', async () => {
    const { link } = linkTo(fakeHub())
    expect(await link.acquire()).toMatchObject({ ok: true, warm: false })
    expect(await link.acquire()).toMatchObject({ ok: true, warm: true })
    const early = linkTo(fakeHub())
    early.link.warmUp()
    await flush()
    expect(await early.link.acquire()).toMatchObject({ ok: true, warm: true })
  })

  it('keeps the last word of the hub, and tells it for each connection with its address', async () => {
    let features: readonly 'auto'[] | null = null
    const hub = fakeHub((message, socket) => {
      const welcome = { t: 'welcome', limits: { streams: 8 } } as const
      if (message.t !== 'hello') return
      socket.say(features === null ? welcome : { ...welcome, features: [...features] })
    })
    const onHubWord = vi.fn<NonNullable<HubLinkDeps['onHubWord']>>()
    const mintTicket = async (): Promise<Ticket> => ({ ok: true, ticket: 'one' })
    const link = new HubLink(
      { mintTicket, dialerOf: () => hub.dial, random: () => 0, onHubWord },
      HUB,
    )
    expect(link.hubWord).toBeNull()
    await link.acquire()
    expect(link.hubWord).toEqual({ hubUrl: HUB, features: [] })
    // The hub was updated.
    features = ['auto']
    hub.last().drop(1006)
    expect(link.hubWord).toEqual({ hubUrl: HUB, features: [] })
    await link.acquire()
    expect(link.hubWord).toEqual({ hubUrl: HUB, features: ['auto'] })
    link.moveTo('https://other.example')
    expect(link.hubWord).toBeNull()
    await link.acquire()
    expect(onHubWord.mock.calls.map(([word]) => word)).toEqual([
      { hubUrl: HUB, features: [] },
      { hubUrl: HUB, features: ['auto'] },
      { hubUrl: 'https://other.example', features: ['auto'] },
    ])
  })

  it('takes a new ticket for each connection', async () => {
    const hub = fakeHub()
    const { link, mintTicket } = linkTo(hub)
    await link.acquire()
    hub.last().drop(1006)
    expect(await link.acquire()).toMatchObject({ ok: true, warm: false })
    expect(mintTicket).toHaveBeenCalledTimes(2)
  })

  it.each<[string, HubLinkDeps['mintTicket'], number, object]>([
    [
      'a refused ticket at once',
      async (): Promise<Ticket> => ({ ok: false, why: 'failed', detail: 'no right' }),
      0,
      { failure: 'ticket-refused', detail: 'no right' },
    ],
    ['a ticket that fails', () => Promise.reject(new Error('x')), 0, { failure: 'ticket-refused' }],
    [
      'a ticket that does not come',
      () => new Promise(() => undefined),
      1_500,
      { failure: 'ticket-late' },
    ],
    [
      'a person without the right',
      async (): Promise<Ticket> => ({ ok: false, why: 'forbidden', detail: 'x' }),
      0,
      { kind: 'forbidden' },
    ],
  ])('answers %s', async (_name, mint, afterMs, expected) => {
    const { link } = linkTo(fakeHub(), mint)
    const asked = link.acquire()
    await vi.advanceTimersByTimeAsync(afterMs)
    expect(await asked).toMatchObject({ ok: false, ...expected })
  })

  /** A hub that says nothing until it is told to. */
  function silentHub() {
    const hub = { silent: true }
    const fake = fakeHub((message, socket) => {
      if (message.t === 'hello' && !hub.silent) {
        socket.say({ t: 'welcome', limits: { streams: 2 } })
      }
    })
    return { hub, fake, ...linkTo(fake) }
  }

  /** Everybody asks again as soon as they are told no, as the views do. */
  function views(link: HubLink, count: number) {
    const taken: Acquired[] = []
    const ask = async (): Promise<void> => {
      const answer = await link.acquire()
      taken.push(answer)
      if (!answer.ok) await ask()
    }
    for (let view = 0; view < count; view += 1) void ask()
    return taken
  }

  it('tries again at once, then ever more slowly, and once for all the views that wait', async () => {
    const { link, mintTicket } = linkTo(fakeHub(), async () => ({
      ok: false,
      why: 'failed',
      detail: 'x',
    }))
    const startedAt = performance.now()
    const at: number[] = []
    mintTicket.mockImplementation(async () => {
      at.push(Math.round((performance.now() - startedAt) / 1000))
      return { ok: false, why: 'failed', detail: 'x' }
    })
    views(link, 5)
    await vi.advanceTimersByTimeAsync(121_000)
    expect(at).toEqual([0, 0, 1, 3, 7, 15, 31, 61, 91, 121])
  })

  it('gives up on a hub that does not answer in three seconds, and finds it when it is back', async () => {
    const { hub, fake, link } = silentHub()
    const taken = views(link, 3)
    await vi.advanceTimersByTimeAsync(3_000)
    expect(taken[0]).toMatchObject({ ok: false, failure: 'no-connection', againInMs: 0 })
    await vi.advanceTimersByTimeAsync(3_000)
    expect(taken.at(-1)).toMatchObject({ ok: false, againInMs: 1_000 })
    hub.silent = false
    await vi.advanceTimersByTimeAsync(1_000)
    expect(fake.sockets).toHaveLength(3)
    expect(taken.slice(-3).map(({ ok }) => ok)).toEqual([true, true, true])
  })

  it('does not sit out the pause when the network is back, the page is back, or a person asks', async () => {
    const wakes: readonly ((link: HubLink) => void)[] = [
      (link) => link.tryNow(),
      (link) => link.visible(),
      (link) => link.moveTo('https://other.example'),
      (link) => void link.acquire({ atOnce: true }),
    ]
    for (const wake of wakes) {
      const { hub, fake, link } = silentHub()
      const taken = views(link, 2)
      await vi.advanceTimersByTimeAsync(23_000)
      expect(link.pauseMs).toBeGreaterThan(1_000)
      const before = fake.sockets.length
      hub.silent = false
      wake(link)
      await flush()
      expect(fake.sockets).toHaveLength(before + 1)
      expect(taken.slice(-2).map(({ ok }) => ok)).toEqual([true, true])
      link.close()
    }
  })

  it('counts a connection that ends as soon as it is there, not one that held', async () => {
    const hub = fakeHub()
    const { link } = linkTo(hub)
    for (const pauseMs of [0, 1_000, 2_000]) {
      await link.acquire({ atOnce: true })
      hub.last().drop(1006)
      expect(link.pauseMs).toBe(pauseMs)
    }
    await link.acquire({ atOnce: true })
    await vi.advanceTimersByTimeAsync(STEADY_MS)
    hub.last().drop(1006)
    expect(link.pauseMs).toBe(0)
  })

  it.each([
    ['websocket', 3_000],
    ['datachannel', MEDIA_CHANNEL_OPEN_MAX_MS + 3_000],
  ] as const)('gives a %s %i ms from the dial to the welcome', async (kind, limitMs) => {
    const hub = fakeHub(() => undefined)
    const dial: FakeHub['dial'] = (events) => ({ ...hub.dial(events), kind })
    const { link } = linkTo({ ...hub, dial })
    const ended = vi.fn<(result: Acquired) => void>()
    void link.acquire().then(ended)
    await vi.advanceTimersByTimeAsync(limitMs - 1)
    // One set-up at a time: the hub allows a person few of them.
    void link.acquire()
    expect(hub.sockets).toHaveLength(1)
    expect(ended).not.toHaveBeenCalled()
    expect(hub.last().closedWith).toBeNull()
    await vi.advanceTimersByTimeAsync(1)
    expect(ended).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ ok: false, failure: 'no-connection', detail: 'late' }),
    )
    expect(hub.last().closedWith).not.toBeNull()
  })

  it('makes no attempt for a view that is gone', async () => {
    const { fake, link } = silentHub()
    const gone = new AbortController()
    // A wait that does not end with its view goes round without a timer: it would hang this spec, and a phone.
    let looked = 0
    vi.spyOn(gone.signal, 'aborted', 'get').mockImplementation(() => {
      looked += 1
      if (looked > 10) throw new Error('goes round without waiting')
      return gone.signal.reason !== undefined
    })
    void link.acquire()
    await vi.advanceTimersByTimeAsync(3_000)
    void link.acquire()
    await vi.advanceTimersByTimeAsync(3_000)
    const asked = link.acquire({ signal: gone.signal })
    gone.abort()
    expect(await asked).toMatchObject({ ok: false, detail: 'given up' })
    expect(vi.getTimerCount()).toBe(0)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(fake.sockets).toHaveLength(2)
  })

  it('asks a hub that does not know the tickets yet again, like after any failure', async () => {
    let isUp = false
    const { link } = linkTo(fakeHub(), async () =>
      isUp ? { ok: true, ticket: 'one' } : { ok: false, why: 'failed', detail: 'not there yet' },
    )
    expect(await link.acquire()).toMatchObject({ kind: 'failed', failure: 'ticket-refused' })
    expect(link.limit).toBeNull()
    isUp = true
    expect(await link.acquire()).toMatchObject({ ok: true })
  })

  it('asks a hub where this is switched off seldom, and a person at once', async () => {
    const { link, mintTicket } = linkTo(fakeHub(), async () => ({
      ok: false,
      why: 'switched-off',
      detail: 'x',
    }))
    expect(await link.acquire()).toEqual({
      ok: false,
      kind: 'failed',
      failure: 'switched-off',
      detail: 'x',
      againInMs: SWITCHED_OFF_LEAST_MS,
    })
    void Promise.all([link.acquire(), link.acquire()])
    await vi.advanceTimersByTimeAsync(SWITCHED_OFF_LEAST_MS - 1)
    expect(mintTicket).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(mintTicket).toHaveBeenCalledTimes(2)
    await link.acquire({ atOnce: true })
    expect(mintTicket).toHaveBeenCalledTimes(3)
  })

  it('says with each ticket whether it is for another try, so that the hub can be asked why', async () => {
    const hub = fakeHub()
    let isUp = true
    const { link, mintTicket } = linkTo(hub, async () =>
      isUp ? { ok: true, ticket: 'one' } : { ok: false, why: 'failed', detail: 'x' },
    )
    const reasons = (): readonly unknown[] => mintTicket.mock.calls.map(([reason]) => reason)
    link.warmUp()
    await flush()
    hub.last().drop(1006)
    await link.acquire()
    expect(reasons()).toEqual(['warm-up', 'reconnect'])
    link.close()
    await link.acquire()
    expect(reasons()).toEqual(['warm-up', 'reconnect', 'open'])
    isUp = false
    link.close()
    await link.acquire()
    await link.acquire({ atOnce: true })
    expect(reasons().slice(3)).toEqual(['open', 'reconnect'])
  })

  it.each([
    0, 1,
  ])('follows an address that went there and back while the ticket was on its way (%s views)', async (views) => {
    const hub = fakeHub()
    const { link, dialerOf } = linkTo(
      hub,
      () => new Promise((done) => setTimeout(() => done({ ok: true, ticket: 'one' }), 500)),
    )
    if (views > 0) link.onMoved(() => undefined)
    const asked = link.acquire()
    await vi.advanceTimersByTimeAsync(100)
    link.moveTo('https://other.example')
    await vi.advanceTimersByTimeAsync(100)
    link.moveTo(HUB)
    await vi.advanceTimersByTimeAsync(2_000)
    expect(await asked).toMatchObject({ ok: true })
    expect(hub.sockets).toHaveLength(1)
    expect(dialerOf).toHaveBeenLastCalledWith(HUB, 'one')
  })

  it('answers "no connection" when the socket cannot even be made', async () => {
    const link = new HubLink(
      {
        mintTicket: async () => ({ ok: true, ticket: 'one' }),
        dialerOf: () => () => {
          throw new DOMException('no', 'SecurityError')
        },
      },
      HUB,
    )
    expect(await link.acquire()).toMatchObject({
      ok: false,
      failure: 'no-connection',
      detail: 'cannot dial',
    })
    expect(vi.getTimerCount()).toBe(0)
  })

  it('makes no connection when it was closed while the ticket was on its way', async () => {
    const hub = fakeHub()
    const { link } = linkTo(
      hub,
      () => new Promise((done) => setTimeout(() => done({ ok: true, ticket: 'one' }), 100)),
    )
    const asked = link.acquire()
    await vi.advanceTimersByTimeAsync(50)
    link.close()
    await vi.advanceTimersByTimeAsync(1_000)
    expect(await asked).toMatchObject({ ok: false, detail: 'given up' })
    expect(hub.sockets).toEqual([])
  })

  it('knows an address a page cannot connect to without asking for a ticket', async () => {
    const { link, mintTicket } = linkTo(fakeHub())
    link.moveTo('http://hub.example')
    expect(await link.acquire()).toEqual({
      ok: false,
      kind: 'cannot',
      limit: 'insecure-address',
    })
    expect(link.limit).toBe('insecure-address')
    expect(mintTicket).not.toHaveBeenCalled()
  })

  it('opens the new address beside the old one, and tells the views when it is there', async () => {
    const hub = fakeHub()
    const { link } = linkTo(hub)
    const before = await link.acquire()
    const stream = before.ok
      ? before.connection.stream({
          events: { message: vi.fn(), media: vi.fn(), lost: vi.fn() },
          bufferMs: () => 0,
        })
      : null
    const moved = vi.fn()
    link.onMoved(moved)
    link.moveTo('https://other.example')
    expect(before.ok && before.connection.isOpen).toBe(true)
    await flush()
    expect(moved).toHaveBeenCalledTimes(1)
    expect(before.ok && before.connection.isOpen).toBe(true)
    const after = await link.acquire()
    expect(after.ok && before.ok && after.connection !== before.connection).toBe(true)
    // The last stream takes the old connection with it.
    stream?.close()
    await flush()
    expect(before.ok && before.connection.isOpen).toBe(false)
    expect(after.ok && after.connection.isOpen).toBe(true)
  })

  it('closes the connection it is leaving as well', async () => {
    const hub = fakeHub()
    const { link } = linkTo(hub)
    const before = await link.acquire()
    link.onMoved(() => undefined)
    if (!before.ok) throw new Error('not open')
    before.connection.stream({
      events: { message: vi.fn(), media: vi.fn(), lost: vi.fn() },
      bufferMs: () => 0,
    })
    link.moveTo('https://other.example')
    await flush()
    link.close()
    expect(hub.sockets.map(({ closedWith }) => closedWith)).toEqual([1000, 1000])
  })

  it('closes after a while in the background, not when the page is back or the picture stays', async () => {
    for (const [keep, back, open] of [
      [false, false, false],
      [false, true, true],
      [true, false, true],
    ] as const) {
      const { link } = linkTo(fakeHub())
      const taken = await link.acquire()
      link.hidden(keep)
      await vi.advanceTimersByTimeAsync(HIDDEN_CLOSE_MS - 1)
      if (back) link.visible()
      await vi.advanceTimersByTimeAsync(1)
      expect(taken.ok && taken.connection.isOpen).toBe(open)
    }
  })

  it('lets go of a connection that died while the page was away', async () => {
    let gone = false
    const hub = fakeHub((message, socket) => {
      if (gone) return
      if (message.t === 'hello') socket.say({ t: 'welcome', limits: { streams: 2 } })
      if (message.t === 'ping') socket.say({ t: 'pong', id: message.id })
    })
    const { link } = linkTo(hub)
    const taken = await link.acquire()
    link.visible()
    await vi.advanceTimersByTimeAsync(1_000)
    expect(taken.ok && taken.connection.isOpen).toBe(true)
    gone = true
    link.visible()
    await vi.advanceTimersByTimeAsync(1_000)
    expect(taken.ok && taken.connection.isOpen).toBe(false)
  })
})

describe('the pause before the next attempt', () => {
  const pauses = (random: number, least = 0): readonly number[] => {
    const pace = new RetryPace(() => random)
    return Array.from({ length: 8 }, () => pace.next(least))
  }
  it('has an upper limit, and is spread', () => {
    expect(pauses(0)).toEqual([0, 1_000, 2_000, 4_000, 8_000, 16_000, 30_000, PAUSE_MAX_MS])
    expect(pauses(1)).toEqual([0, 700, 1_400, 2_800, 5_600, 11_200, 21_000, 21_000])
  })
  it('is not shorter than the hub asked for', () => {
    expect(pauses(0, 10_000).slice(0, 2)).toEqual([10_000, 10_000])
    expect(pauses(1, 10_000).slice(0, 2)).toEqual([13_000, 13_000])
  })
})
