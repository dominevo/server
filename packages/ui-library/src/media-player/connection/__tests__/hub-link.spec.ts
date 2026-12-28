import { MEDIA_CLOSE_CODES } from '@dominevo/types/media-protocol'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HIDDEN_CLOSE_MS, HubLink, type HubLinkDeps, SILENT_FOR_MS, type Ticket } from '../hub-link'
import { type FakeHub, fakeHub } from './fake-hub'

const HUB = 'https://hub.example'
const flush = async (): Promise<void> => void (await vi.advanceTimersByTimeAsync(0))

function linkTo(
  hub: FakeHub,
  mint: HubLinkDeps['mintTicket'] = async () => ({ ok: true, ticket: 'one' }),
) {
  const mintTicket = vi.fn(mint)
  const dialerOf = vi.fn((hubUrl: string) => (hubUrl.startsWith('https:') ? hub.dial : null))
  return { link: new HubLink({ mintTicket, dialerOf }, HUB), mintTicket, dialerOf }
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
      async (): Promise<Ticket> => ({ ok: false, detail: 'no right' }),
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

  it('gives up on a hub that does not answer in three seconds, and for minutes says so at once', async () => {
    const { hub, fake, link, mintTicket } = silentHub()
    const asked = link.acquire()
    await vi.advanceTimersByTimeAsync(3_000)
    expect(await asked).toMatchObject({ ok: false, failure: 'no-connection' })
    hub.silent = false
    link.warmUp()
    expect(await link.acquire()).toMatchObject({ ok: false, failure: 'no-connection' })
    expect(mintTicket).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(SILENT_FOR_MS)
    expect(await link.acquire()).toMatchObject({ ok: true })
    expect(fake.sockets).toHaveLength(2)
  })

  it('tries at once at another address, or on a page that was made anew', async () => {
    const { hub, fake, link } = silentHub()
    const asked = link.acquire()
    await vi.advanceTimersByTimeAsync(3_000)
    await asked
    hub.silent = false
    expect(await linkTo(fake).link.acquire()).toMatchObject({ ok: true })
    link.moveTo('https://other.example')
    expect(await link.acquire()).toMatchObject({ ok: true })
  })

  it('does not hold it against the hub when the page was away, or a right had changed', async () => {
    const away = silentHub()
    const asked = away.link.acquire()
    away.link.hidden(true)
    await vi.advanceTimersByTimeAsync(3_000)
    await asked
    away.link.visible()
    away.hub.silent = false
    expect(await away.link.acquire()).toMatchObject({ ok: true })
    const changed = silentHub()
    const first = changed.link.acquire()
    await flush()
    changed.fake.last().drop(MEDIA_CLOSE_CODES['access-changed'])
    expect(await first).toMatchObject({ ok: false, detail: 'access-changed' })
    changed.hub.silent = false
    expect(await changed.link.acquire()).toMatchObject({ ok: true })
  })

  it('does not hold it against the hub when the device slept meanwhile', async () => {
    const { hub, fake, link } = silentHub()
    const asked = link.acquire()
    await vi.advanceTimersByTimeAsync(1_000)
    // The timer of a device that sleeps stands still, the time of day does not.
    vi.setSystemTime(Date.now() + 60_000)
    await vi.advanceTimersByTimeAsync(2_000)
    expect(await asked).toMatchObject({ ok: false, failure: 'no-connection' })
    const again = link.acquire()
    await flush()
    vi.setSystemTime(Date.now() + 60_000)
    fake.last().drop(1006)
    expect(await again).toMatchObject({ ok: false, detail: 'link' })
    hub.silent = false
    expect(await link.acquire()).toMatchObject({ ok: true })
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
    expect(await link.acquire()).toEqual({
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
    expect(await link.acquire()).toMatchObject({ ok: false, failure: 'insecure-address' })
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
