/** A call given up while the hub is away is never delivered, over the client a System builds. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WebSocket, WebSocketServer } from 'ws'
import { System } from '../system.js'

const received: string[] = []

interface Hub {
  readonly port: number
  readonly stop: () => Promise<void>
}

async function startHub(port: number): Promise<Hub> {
  const server = new WebSocketServer({ port, host: '127.0.0.1' })
  server.on('connection', (socket) => {
    socket.on('message', (raw) => void received.push(String(raw)))
  })
  await new Promise<void>((resolve) => server.once('listening', () => resolve()))
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('no TCP address')
  return {
    port: address.port,
    stop: () =>
      new Promise((resolve) => {
        for (const socket of server.clients) socket.terminate()
        server.close(() => resolve())
      }),
  }
}

const got = (path: string): boolean => received.some((message) => message.includes(path))

beforeEach(() => {
  received.length = 0
  vi.stubGlobal('WebSocket', WebSocket)
})
afterEach(() => {
  vi.unstubAllGlobals()
})

describe('a call with a signal', () => {
  it('leaves the queue when it is given up; one that is not given up is delivered', async () => {
    let hub = await startHub(0)
    const system = new System({
      serverUrl: `http://127.0.0.1:${hub.port}`,
      useWebSocket: true,
      retryDelayMs: 20,
    })
    const states: string[] = []
    system.subscribeConnectionEvents((state) => states.push(state))
    await vi.waitFor(() => expect(states).toContain('connected'))
    await hub.stop()
    await vi.waitFor(() => expect(states).toContain('disconnected'))

    const giveUp = new AbortController()
    const { trpcClient } = system
    const lost = trpcClient.system.info.query(undefined, { signal: giveUp.signal })
    const kept = trpcClient.auth.me.query().catch(() => undefined)
    giveUp.abort()
    await expect(lost).rejects.toThrow('taken back')

    hub = await startHub(hub.port)
    await vi.waitFor(() => expect(got('auth.me')).toBe(true), { timeout: 5_000 })
    expect(got('system.info')).toBe(false)
    await hub.stop()
    system.close()
    await kept
  })
})
