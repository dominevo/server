import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HIDDEN_CLOSE_MS, HubLink, type HubLinkDeps, type Ticket } from '../hub-link'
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

  it('gives up on a hub that does not answer in three seconds, and tries again when asked', async () => {
    let silent = true
    const hub = fakeHub((message, socket) => {
      if (message.t === 'hello' && !silent) socket.say({ t: 'welcome', limits: { streams: 2 } })
    })
    const { link } = linkTo(hub)
    const asked = link.acquire()
    await vi.advanceTimersByTimeAsync(3_000)
    expect(await asked).toMatchObject({ ok: false, failure: 'no-connection' })
    silent = false
    expect(await link.acquire()).toMatchObject({ ok: true })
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
    const moved = vi.fn()
    link.onMoved(moved)
    link.moveTo('https://other.example')
    expect(before.ok && before.connection.isOpen).toBe(true)
    await flush()
    expect(moved).toHaveBeenCalledTimes(1)
    expect(before.ok && before.connection.isOpen).toBe(true)
    expect(before.ok && link.isCurrent(before.connection)).toBe(false)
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
