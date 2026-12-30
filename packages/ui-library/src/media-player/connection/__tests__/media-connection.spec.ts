import { MEDIA_CLOSE_CODES } from '@dominevo/types/media-protocol'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { dialWebSocket, mediaSocketUrl } from '../carrier'
import { MediaConnection, PING_EVERY_MS, PONG_MAX_MS, type StreamEvents } from '../media-connection'
import { type FakeHub, fakeHub } from './fake-hub'

const quiet = { ready: () => undefined, ended: () => undefined }
const streamEvents = (): StreamEvents => ({ message: vi.fn(), media: vi.fn(), lost: vi.fn() })
const flush = async (): Promise<void> => void (await vi.advanceTimersByTimeAsync(0))

async function connected(hub: FakeHub = fakeHub(), events = quiet): Promise<MediaConnection> {
  const connection = new MediaConnection(hub.dial, events)
  await flush()
  return connection
}

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

describe('the media connection', () => {
  it('introduces itself before anything else, and is ready with the limits of the hub', async () => {
    const hub = fakeHub()
    const ready = vi.fn()
    const connection = new MediaConnection(hub.dial, { ...quiet, ready })
    expect(connection.stream({ events: streamEvents(), bufferMs: () => 0 })).toBeNull()
    await flush()
    expect(hub.last().heard[0]).toEqual({ t: 'hello', caps: [] })
    expect(ready).toHaveBeenCalledWith({ streams: 8 })
  })

  it('opens no more streams than the hub said, also when that is one', async () => {
    const hub = fakeHub((message, socket) => {
      if (message.t === 'hello') socket.say({ t: 'welcome', limits: { streams: 1 } })
    })
    const connection = await connected(hub)
    const first = connection.stream({ events: streamEvents(), bufferMs: () => 0 })
    expect(connection.stream({ events: streamEvents(), bufferMs: () => 0 })).toBeNull()
    first?.close()
    // A number is never used twice.
    expect(connection.stream({ events: streamEvents(), bufferMs: () => 0 })?.id).toBe(2)
  })

  it('gives each stream its own messages, and a closed one nothing', async () => {
    const hub = fakeHub()
    const connection = await connected(hub)
    const [one, two] = [streamEvents(), streamEvents()]
    const handle = connection.stream({ events: one, bufferMs: () => 0 })
    connection.stream({ events: two, bufferMs: () => 0 })
    hub.last().say({ t: 'state', stream: 2, state: 'live' })
    hub.last().picture(1, 0, { keyframe: true }, 100_000)
    expect(two.message).toHaveBeenCalledTimes(1)
    expect(one.message).not.toHaveBeenCalled()
    // A picture in pieces arrives once, whole.
    expect(one.media).toHaveBeenCalledTimes(1)
    expect(vi.mocked(one.media).mock.calls[0]?.[1].byteLength).toBe(100_004)
    handle?.close()
    hub.last().picture(1, 40)
    hub.last().say({ t: 'state', stream: 1, state: 'live' })
    expect(one.media).toHaveBeenCalledTimes(1)
    expect(one.message).not.toHaveBeenCalled()
    await flush()
    expect(hub.last().said('close')).toEqual([{ t: 'close', stream: 1 }])
  })

  it('confirms the newest whole picture with what waits, every quarter of a second or 256 KB', async () => {
    const hub = fakeHub()
    const connection = await connected(hub)
    connection.stream({ events: streamEvents(), bufferMs: () => 120.4 })
    hub.last().config(1)
    hub.last().picture(1, 0, { keyframe: true })
    hub.last().picture(1, 40)
    await flush()
    expect(hub.last().said('ack')).toEqual([{ t: 'ack', stream: 1, seq: 2, bufferMs: 120 }])
    await vi.advanceTimersByTimeAsync(250)
    // Never from a timer: only a picture that is here is confirmed.
    expect(hub.last().said('ack')).toHaveLength(1)
    hub.last().picture(1, 80)
    hub.last().picture(1, 120, {}, 256 * 1024)
    await flush()
    expect(
      hub
        .last()
        .said('ack')
        .map(({ seq }) => seq),
    ).toEqual([2, 4, 5])
  })

  it('skips what a later hub says, and ends on bytes nobody can read', async () => {
    const hub = fakeHub()
    const ended = vi.fn()
    const connection = await connected(hub, { ...quiet, ended })
    hub.last().sayText('{"t":"from-the-future","stream":1}')
    expect(connection.isOpen).toBe(true)
    hub.last().sayBytes(new Uint8Array(3))
    expect(ended).toHaveBeenCalledWith('protocol-error')
    expect(hub.last().closedWith).toBe(MEDIA_CLOSE_CODES['protocol-error'])
  })

  it('knows why it ended from the word, and from the close code when the word was lost', async () => {
    for (const viaCode of [false, true]) {
      const hub = fakeHub()
      const ended = vi.fn()
      const events = streamEvents()
      const connection = await connected(hub, { ...quiet, ended })
      connection.stream({ events, bufferMs: () => 0 })
      if (!viaCode) hub.last().say({ t: 'bye', reason: 'access-changed' })
      hub.last().drop(MEDIA_CLOSE_CODES['access-changed'])
      expect(ended.mock.calls).toEqual([['access-changed']])
      expect(events.lost).toHaveBeenCalledExactlyOnceWith('access-changed')
    }
    const hub = fakeHub()
    const ended = vi.fn()
    await connected(hub, { ...quiet, ended })
    hub.last().drop(1006)
    expect(ended).toHaveBeenCalledWith('link')
  })

  it('knows how far the hub is, from the start and again with each answer', async () => {
    let roundTripMs = 400
    const hub = fakeHub((message, socket) => {
      setTimeout(() => {
        if (message.t === 'hello') socket.say({ t: 'welcome', limits: { streams: 8 } })
        if (message.t === 'ping') socket.say({ t: 'pong', id: message.id })
      }, roundTripMs)
    })
    const connection = await connected(hub)
    await vi.advanceTimersByTimeAsync(400)
    expect(connection.roundTripMs).toBeNull()
    await vi.advanceTimersByTimeAsync(400)
    expect(connection.roundTripMs).toBe(400)
    roundTripMs = 30
    connection.ping()
    await vi.advanceTimersByTimeAsync(30)
    expect(connection.roundTripMs).toBe(30)
  })

  it('keeps the line open with a ping, and stops with the connection', async () => {
    const hub = fakeHub()
    const connection = await connected(hub)
    // The first one measures how far the hub is.
    expect(hub.last().said('ping')).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(PING_EVERY_MS)
    expect(hub.last().said('ping')).toHaveLength(2)
    connection.close()
    await vi.advanceTimersByTimeAsync(PING_EVERY_MS * 2)
    expect(hub.last().said('ping')).toHaveLength(2)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('ends when a ping has no answer, and tells its streams', async () => {
    let isUp = true
    const hub = fakeHub((message, socket) => {
      if (!isUp) return
      if (message.t === 'hello') socket.say({ t: 'welcome', limits: { streams: 8 } })
      if (message.t === 'ping') socket.say({ t: 'pong', id: message.id })
    })
    const connection = await connected(hub)
    const events = streamEvents()
    connection.stream({ events, bufferMs: () => 0 })
    await vi.advanceTimersByTimeAsync(PING_EVERY_MS + PONG_MAX_MS)
    expect(connection.isOpen).toBe(true)
    isUp = false
    await vi.advanceTimersByTimeAsync(PING_EVERY_MS + PONG_MAX_MS)
    expect(events.lost).toHaveBeenCalledExactlyOnceWith('link')
    expect(hub.last().closedWith).toBe(MEDIA_CLOSE_CODES.normal)
  })

  it('takes pictures for an answer, and asks again after the page was asleep', async () => {
    let answersPing = false
    const hub = fakeHub((message, socket) => {
      if (message.t === 'hello') socket.say({ t: 'welcome', limits: { streams: 8 } })
      if (message.t === 'ping' && answersPing) socket.say({ t: 'pong', id: message.id })
    })
    let asleepMs = 0
    const connection = new MediaConnection(hub.dial, quiet, () => performance.now() + asleepMs)
    await flush()
    await vi.advanceTimersByTimeAsync(PING_EVERY_MS + 1_000)
    hub.last().picture(1, 0)
    await vi.advanceTimersByTimeAsync(PONG_MAX_MS)
    expect(connection.isOpen).toBe(true)
    await vi.advanceTimersByTimeAsync(PING_EVERY_MS - PONG_MAX_MS - 500)
    // The timer of a page that slept is late: it says nothing of the hub.
    asleepMs = 600_000
    answersPing = true
    await vi.advanceTimersByTimeAsync(PONG_MAX_MS)
    expect(connection.isOpen).toBe(true)
    await vi.advanceTimersByTimeAsync(PONG_MAX_MS)
    expect(connection.isOpen).toBe(true)
  })
})

describe('the web socket', () => {
  it('goes to the media address of the hub, below its path, with the ticket', () => {
    const of = (hubUrl: string, ticket: string | null): string | null =>
      mediaSocketUrl({ hubUrl, ticket })
    expect(of('https://hub.example:4443/', 'a b')).toBe(
      'wss://hub.example:4443/addon/stream-broker/live-ws?ticket=a%20b',
    )
    expect(of('https://relay.example/api/p/1', null)).toBe(
      'wss://relay.example/api/p/1/addon/stream-broker/live-ws',
    )
    expect(of('file:///player.html', null)).toBeNull()
    expect(of('', null)).toBeNull()
  })

  it('keeps what is said before it is open', () => {
    const sent: unknown[] = []
    class Socket extends EventTarget {
      static readonly CONNECTING = 0
      static readonly OPEN = 1
      readyState = 0
      binaryType = 'blob'
      bufferedAmount = 0
      send = (data: unknown): void => void sent.push(data)
      close = (): void => undefined
    }
    const made: Socket[] = []
    vi.stubGlobal(
      'WebSocket',
      class extends Socket {
        constructor() {
          super()
          made.push(this)
        }
      },
    )
    const message = vi.fn()
    const carrier = dialWebSocket('wss://hub.example', { message, closed: () => undefined })
    carrier.send('hello')
    expect(sent).toEqual([])
    const [socket] = made
    if (socket === undefined) throw new Error('no socket')
    socket.readyState = 1
    socket.dispatchEvent(new Event('open'))
    expect(sent).toEqual(['hello'])
    socket.dispatchEvent(new MessageEvent('message', { data: 'text' }))
    expect(message).toHaveBeenCalledWith('text')
    expect(socket.binaryType).toBe('arraybuffer')
    expect(carrier.waitingBytes).toBe(0)
    socket.bufferedAmount = 700
    expect(carrier.waitingBytes).toBe(700)
    vi.unstubAllGlobals()
  })
})
