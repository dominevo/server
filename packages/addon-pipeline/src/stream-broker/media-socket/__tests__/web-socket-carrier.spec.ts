/**
 * The web socket as a carrier (planning#1368), over a real one on the loopback.
 *
 * Disarm: no bound in `send` -> "a client that confirms and does not read"; no ping behind the last
 * byte -> "confirms all of it"; `heard` always true -> "says nothing at all".
 */
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { WebSocket, WebSocketServer } from 'ws'
import { SOCKET_BUFFER_MAX_BYTES, SOCKET_SILENCE_CHECK_MS } from '../limits.js'
import { WebSocketCarrier } from '../web-socket-carrier.js'
import { fakeTime, pass } from './fixtures/socket-rig.js'

const cleanups: (() => void)[] = []
afterEach(() => {
  vi.useRealTimers()
  for (const clean of cleanups.splice(0)) clean()
})

interface Pair {
  readonly carrier: WebSocketCarrier
  readonly hubSide: WebSocket
  readonly client: WebSocket
  readonly confirmed: number[]
  readonly lost: string[]
}

async function pair(autoPong = true): Promise<Pair> {
  const server = new WebSocketServer({ port: 0, host: '127.0.0.1', autoPong: false })
  await once(server, 'listening')
  const { port }: Pick<AddressInfo, 'port'> = addressOf(server)
  const connected = new Promise<WebSocket>((done) => server.once('connection', done))
  const client = new WebSocket(`ws://127.0.0.1:${port}`, { autoPong })
  client.on('error', () => {})
  const hubSide = await connected
  if (client.readyState !== client.OPEN) await once(client, 'open')
  const confirmed: number[] = []
  const lost: string[] = []
  const carrier = new WebSocketCarrier(hubSide, {
    confirmed: (total) => confirmed.push(total),
    lost: (detail) => lost.push(detail),
    text: () => {},
    binary: () => {},
  })
  cleanups.push(() => {
    client.terminate()
    hubSide.terminate()
    server.close()
  })
  return { carrier, hubSide, client, confirmed, lost }
}

function addressOf(server: WebSocketServer): AddressInfo {
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('not listening')
  return address
}

describe('the web socket carrier', () => {
  it('confirms all of it: after every piece of 16 KB, and behind the last byte', async () => {
    const { carrier, confirmed } = await pair()
    carrier.send(new Uint8Array(20_000))
    carrier.send('hello')
    carrier.send(new Uint8Array(100))
    await vi.waitFor(() => expect(confirmed.at(-1)).toBe(20_105))
    expect(confirmed).toEqual([20_000, 20_105])
  })

  it('a client that confirms and does not read: what waits here has a bound', async () => {
    const { carrier, hubSide, client } = await pair()
    client.pause()
    const piece = new Uint8Array(64 * 1024)
    const fill = async (): Promise<void> => {
      for (let count = 0; count < 2_000; count += 1) {
        carrier.send(piece)
        if (count % 16 === 0) await new Promise((done) => setImmediate(done))
      }
    }
    await expect(fill()).rejects.toThrow('does not take')
    expect(hubSide.bufferedAmount).toBeLessThanOrEqual(SOCKET_BUFFER_MAX_BYTES + 64 * 1024)
  })

  it('answers a ping of the client', async () => {
    const { client } = await pair()
    client.ping('abc')
    const [data] = await once(client, 'pong')
    expect(String(data)).toBe('abc')
  })

  it('says nothing at all, not even to a ping: lost', async () => {
    fakeTime()
    const { lost } = await pair(false)
    await pass(SOCKET_SILENCE_CHECK_MS + 500)
    expect(lost).toEqual([])
    await pass(SOCKET_SILENCE_CHECK_MS + 500)
    expect(lost).toEqual(['silent'])
  })

  it('is quiet but there: kept', async () => {
    fakeTime()
    const { lost } = await pair()
    await pass(SOCKET_SILENCE_CHECK_MS * 4)
    expect(lost).toEqual([])
  })

  it('cuts a client that does not close after the goodbye', async () => {
    const { carrier, hubSide, client, lost } = await pair()
    client.pause()
    fakeTime()
    carrier.close('access-changed')
    await pass(4_000)
    expect(hubSide.readyState).toBe(hubSide.CLOSED)
    expect(lost).toEqual([])
  })
})
