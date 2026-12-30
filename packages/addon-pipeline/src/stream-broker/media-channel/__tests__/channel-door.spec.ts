/**
 * The data channel door on the real WebRTC stack (planning#1368): a browser that hides its address or
 * names none is answered, the hub answers with its own addresses only, and what one person can make it
 * hold has an end. What both carriers must do is in `media-socket/__tests__/media-socket.spec.ts`.
 *
 * Disarm: the client's text given to the stack -> "names none" with `end-of-candidates`; `stunServer`
 * left alone, or all addresses of the host -> "only its own addresses"; no `isBusy` -> "set-ups"; no
 * `guardPeer` -> "another certificate"; no open timer -> "not open in time"; no `isOurs` -> "is
 * not taken"; no `holdsTooMuch` -> "leaves parts"; no `res.once('close')` -> "the hub hangs up";
 * the place kept until the stack answers -> "before there is an answer".
 */
import { MEDIA_CHANNEL_OPEN_MAX_MS } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HELLO_MAX_MS } from '../../media-session/limits.js'
import {
  type ChannelClient,
  type DialOptions,
  fakeTime,
  pass,
  SocketRig,
} from '../../media-socket/__tests__/fixtures/socket-rig.js'
import {
  CHANNEL_GONE_MS,
  CHANNEL_SILENCE_CHECK_MS,
  SETUPS_IN_TOTAL,
  SETUPS_PER_PERSON,
} from '../limits.js'
import { ChannelCaller } from './fixtures/channel-client.js'

let rig: SocketRig
beforeEach(async () => {
  rig = await new SocketRig('data-channel').start()
})
afterEach(async () => {
  vi.useRealTimers()
  await rig.stop()
})

const showsCamera = async (client: ChannelClient): Promise<void> => {
  client.page.say({ t: 'hello', caps: [] })
  client.open(1, 101)
  await vi.waitFor(() => expect(client.page.units(1).length).toBeGreaterThan(3))
}
/** The cameras run on real time, whatever the timers of the hub do. */
const camerasRunFor = async (ms: number): Promise<void> => {
  const until = Date.now() + ms
  while (Date.now() < until) await new Promise((done) => setImmediate(done))
}
const notOpened = (): string => String(rig.lines('media channel not opened')[0]?.meta?.detail)
/** An offer whose client never comes. */
const abandoned = async (options: DialOptions = {}) => {
  const caller = new ChannelCaller()
  const posted = await rig.post(options, await caller.offer())
  await caller.close()
  return posted
}

describe('a browser that does not say where it is', () => {
  it.each([
    ['hides its address behind a name', 'hidden'],
    ['names none', 'none'],
  ] as const)('%s: the channel opens and shows a camera', async (_what, candidates) => {
    const offer = await new ChannelCaller({ candidates }).offer()
    const named = offer.split('\r\n').filter((line) => line.startsWith('a=candidate:'))
    expect(named.every((line) => line.includes('.local'))).toBe(true)
    expect(named.length > 0).toBe(candidates === 'hidden')
    const client = await rig.dialChannel({ channel: { candidates } })
    await showsCamera(client)
    expect(client.page.refusals).toEqual([])
  })

  it('the hub answers with only its own addresses: no name of the client, nothing from outside', async () => {
    // Not one that this host would find by itself, whatever host runs this.
    rig.addresses = () => ['127.0.0.1']
    const { answer } = await abandoned()
    const candidates = (answer ?? '')
      .split('\r\n')
      .filter((line) => line.startsWith('a=candidate:'))
      .map((line) => line.split(' '))
    expect(candidates.map(([, , , , address, , , type]) => [address, type])).toEqual([
      ['127.0.0.1', 'host'],
    ])
    expect(answer).not.toMatch(/\.local|m=(?:audio|video)|srflx|relay/)
  })
})

describe('what is not a client of the offer', () => {
  it('another certificate than the offer names: never opened', async () => {
    const caller = new ChannelCaller()
    const offer = await caller.offer()
    const other = offer.replace(
      /(a=fingerprint:sha-256 )(..)/,
      (_all, name: string, first: string) => `${name}${first === '00' ? '01' : '00'}`,
    )
    const posted = await rig.post({}, other)
    await caller.take(posted.answer ?? '')
    await vi.waitFor(() => expect(posted.line.ended).toBe(true))
    expect(notOpened()).toBe('not the client of the offer')
    expect(caller.channel.readyState).not.toBe('open')
    await caller.close()
  })

  it.each([
    ['another name', { label: 'other' }],
    ['a channel that may lose', { channel: { maxRetransmits: 1 } }],
    ['a channel without order', { channel: { ordered: false } }],
  ])('%s: is not taken', async (_what, channel) => {
    await rig.dialChannel({ channel })
    await vi.waitFor(() => expect(notOpened()).toBe('not the channel of this protocol'))
    expect(rig.lines('media connection opened')).toEqual([])
  })

  it('a second channel ends the connection', async () => {
    const client = await rig.dialChannel()
    client.caller.addChannel()
    await vi.waitFor(() => expect(client.line.ended).toBe(true))
    expect(rig.lines('media session ended')).toMatchObject([
      { meta: { detail: 'a second channel' } },
    ])
  })

  it('leaves parts of messages here and no end: cut', async () => {
    const client = await rig.dialChannel()
    client.send(Buffer.alloc(2 * 1024 * 1024))
    await vi.waitFor(() => expect(client.line.ended).toBe(true), 5_000)
    expect(rig.lines('media session ended')).toMatchObject([
      { meta: { detail: 'too much of it in parts' } },
    ])
  })
})

describe('what can be held', () => {
  it('an offer that is none, or too long: refused, and nothing is held', async () => {
    const refusal = { status: 400, body: '{"reason":"offer"}' }
    expect(await rig.refused({ offer: 'v=0' })).toEqual(refusal)
    expect(await rig.refused({ offer: 'x'.repeat(200_000) })).toEqual(refusal)
    rig.settings = { ...rig.settings, connectionsPerHub: 1 }
    await rig.dial()
  })

  it('set-ups of one person: the newest is refused, another person is not', async () => {
    for (let i = 0; i < SETUPS_PER_PERSON; i += 1) await abandoned()
    expect(await rig.refused()).toEqual({ status: 429, body: '{"reason":"busy"}' })
    await rig.dial({ user: 'bob' })
  })

  it('set-ups of everybody', async () => {
    for (let i = 0; i < SETUPS_IN_TOTAL; i += 1) {
      await abandoned({ user: `person-${String(Math.floor(i / SETUPS_PER_PERSON))}` })
    }
    expect((await rig.refused({ user: 'one-more' })).status).toBe(429)
  })

  it('open channels are no set-ups: a person may have more of them', async () => {
    for (let i = 0; i < SETUPS_PER_PERSON + 1; i += 1) await rig.dial()
    expect(rig.lines('media connection opened')).toHaveLength(SETUPS_PER_PERSON + 1)
  })

  it('not open in time: over, and the place is free', async () => {
    rig.settings = { ...rig.settings, connectionsPerHub: 1 }
    fakeTime()
    const posted = await abandoned()
    await pass(MEDIA_CHANNEL_OPEN_MAX_MS - 500)
    expect(posted.line.ended).toBe(false)
    await pass(1_000)
    await vi.waitFor(() => expect(posted.line.ended).toBe(true))
    expect(notOpened()).toBe('not open in time')
    await rig.dial()
  })

  it('no address at home or on the mesh: refused, and the place is free', async () => {
    await rig.stop()
    rig = new SocketRig('data-channel')
    rig.addresses = () => []
    await rig.start()
    rig.settings = { ...rig.settings, connectionsPerHub: 1 }
    const none = { status: 503, body: '{"reason":"unavailable"}' }
    expect(await rig.refused()).toEqual(none)
    expect(await rig.refused()).toEqual(none)
  })
})

describe('the end', () => {
  it('the hub hangs up: the client is let go with its cameras', async () => {
    const client = await rig.dialChannel()
    await showsCamera(client)
    client.line.hangUp()
    await vi.waitFor(() => expect(rig.cameras[0]?.closed).toBe(true))
    await vi.waitFor(() => expect(client.closed).not.toBeNull())
    expect(rig.lines('media session ended')).toMatchObject([
      { meta: { reason: 'carrier-lost', detail: 'closed by the hub', carrier: 'data-channel' } },
    ])
  })

  it('the hub hangs up during the set-up: nothing is left', async () => {
    rig.settings = { ...rig.settings, connectionsPerHub: 1 }
    const posted = await abandoned()
    posted.line.hangUp()
    await vi.waitFor(() => expect(notOpened()).toBe('closed by the hub'))
    await rig.dial()
  })

  it('the hub hangs up before there is an answer: the place is free at once', async () => {
    rig.settings = { ...rig.settings, connectionsPerHub: 1 }
    const stack = rig.werift
    const loading = vi.fn(() => new Promise<never>(() => {}))
    rig.werift = loading
    const hub = new AbortController()
    const offer = await new ChannelCaller().offer()
    const lost = expect(rig.post({ signal: hub.signal }, offer)).rejects.toThrow('aborted')
    await vi.waitFor(() => expect(loading).toHaveBeenCalled())
    hub.abort()
    await lost
    rig.werift = stack
    await vi.waitFor(() => rig.dial())
  })

  it('the client is over: the hub is told', async () => {
    const client = await rig.dialChannel()
    expect(client.line.ended).toBe(false)
    client.leave()
    await vi.waitFor(() => expect(client.line.ended).toBe(true))
  })

  it.each([
    ['switched off', 'switched off'],
    ['the plane stops', 'the hub stops'],
  ])('%s: set-ups end too', async (what, detail) => {
    const posted = await abandoned()
    rig.settings = { ...rig.settings, enabled: false }
    if (what === 'switched off') rig.served?.settingsChanged()
    else await rig.served?.dispose()
    await vi.waitFor(() => expect(posted.line.ended).toBe(true))
    expect(notOpened()).toBe(detail)
  })

  it('clients that are gone without a word make room for the next one of their person', async () => {
    rig.settings = { ...rig.settings, connectionsPerPerson: 2 }
    fakeTime()
    const gone = [await rig.dialChannel(), await rig.dialChannel()]
    for (const client of gone) await showsCamera(client)
    for (const { caller } of gone) caller.vanish()
    await camerasRunFor(100)
    await pass(CHANNEL_GONE_MS - 1_000, 100)
    // It may only be a phone between two networks.
    expect((await rig.refused()).status).toBe(429)
    await pass(1_500, 100)
    const next = await rig.dialChannel()
    await showsCamera(next)
    await vi.waitFor(() => expect(gone.filter(({ line }) => line.ended)).toHaveLength(1))
    expect(rig.lines('media session ended')).toMatchObject([
      { meta: { reason: 'carrier-lost', detail: 'gone, and its place is needed' } },
    ])
  })

  it('one that is there keeps its place, whether it shows a camera or nothing', async () => {
    rig.settings = { ...rig.settings, connectionsPerPerson: 2 }
    fakeTime()
    const [shows, idle] = [await rig.dialChannel(), await rig.dialChannel()]
    await showsCamera(shows)
    idle.page.say({ t: 'hello', caps: [] })
    await pass(2 * CHANNEL_GONE_MS, 100)
    expect((await rig.refused()).status).toBe(429)
    expect([shows.line.ended, idle.line.ended]).toEqual([false, false])
  })

  it('the client is gone without a word: noticed, and everything is free', async () => {
    fakeTime()
    const client = await rig.dialChannel()
    client.page.say({ t: 'hello', caps: [] })
    await pass(HELLO_MAX_MS + 1_000)
    expect(client.line.ended).toBe(false)
    client.caller.vanish()
    await pass(2 * CHANNEL_SILENCE_CHECK_MS + 500, 500)
    await vi.waitFor(() => expect(client.line.ended).toBe(true))
    expect(rig.lines('media session ended')).toMatchObject([
      { meta: { reason: 'carrier-lost', detail: 'silent' } },
    ])
  })
})
