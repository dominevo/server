/** A command over the real tRPC socket: a hub that is away never receives it later. */
import { createTRPCClient, createWSClient, wsLink } from '@trpc/client'
import { initTRPC } from '@trpc/server'
import { applyWSSHandler } from '@trpc/server/adapters/ws'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WebSocket, WebSocketServer } from 'ws'
import { takeBackLink } from '../../../../../sdk/src/take-back-link'
import { reportSdkConnectionState } from '../../../lib/connection-health'
import { CommandNotSent, sendNow } from '../send-now'

const received: string[] = []
const t = initTRPC.create()
const router = t.router({
  unlock: t.procedure.mutation(() => {
    received.push('unlock')
    return 'done'
  }),
  hello: t.procedure.query(() => 'hello'),
})

interface Hub {
  readonly port: number
  readonly stop: () => Promise<void>
}

async function startHub(port: number): Promise<Hub> {
  const wss = new WebSocketServer({ port, host: '127.0.0.1' })
  applyWSSHandler({ wss, router })
  await new Promise<void>((resolve) => wss.once('listening', () => resolve()))
  const address = wss.address()
  if (address === null || typeof address === 'string') throw new Error('no TCP address')
  return {
    port: address.port,
    stop: () =>
      new Promise((resolve) => {
        for (const socket of wss.clients) socket.terminate()
        wss.close(() => resolve())
      }),
  }
}

/** `told: false` is the moment before the page notices that the socket is gone. */
function connect(port: number, told = true) {
  const states: string[] = []
  const tell = (state: 'connected' | 'disconnected') => (): void => {
    states.push(state)
    if (told) reportSdkConnectionState(state)
  }
  const socket = createWSClient({
    url: `ws://127.0.0.1:${port}`,
    retryDelayMs: () => 20,
    onOpen: tell('connected'),
    onClose: tell('disconnected'),
  })
  const client = createTRPCClient<typeof router>({
    links: [takeBackLink<typeof router>(), wsLink({ client: socket })],
  })
  const press = (deadlineMs?: number): Promise<string> =>
    sendNow((signal) => client.unlock.mutate(undefined, { signal }), deadlineMs)
  return { client, press, socket, states }
}

let hub: Hub
let page: ReturnType<typeof connect>

async function hubGoes(): Promise<void> {
  await hub.stop()
  await vi.waitFor(() => expect(page.states).toContain('disconnected'))
}

/** The answer to a later question: whatever was queued has been delivered before it. */
async function hubIsBack(): Promise<void> {
  hub = await startHub(hub.port)
  // The client refuses a question asked between two tries to connect.
  await vi.waitFor(async () => expect(await page.client.hello.query()).toBe('hello'))
}

beforeEach(async () => {
  received.length = 0
  // The socket of Node refuses the events of the test page.
  vi.stubGlobal('WebSocket', WebSocket)
  vi.stubGlobal('fetch', () => Promise.reject(new Error('down')))
  hub = await startHub(0)
})
afterEach(async () => {
  await page.socket.close()
  await hub.stop()
  reportSdkConnectionState('connected')
  vi.unstubAllGlobals()
})

describe('a command to a hub', () => {
  it('runs while it is connected', async () => {
    page = connect(hub.port)
    await page.client.hello.query()
    await expect(page.press()).resolves.toBe('done')
    expect(received).toEqual(['unlock'])
  })

  it('is refused while the hub is away, and is not delivered when it is back', async () => {
    page = connect(hub.port)
    await page.client.hello.query()
    await hubGoes()
    const pressed = page.press().catch((error: unknown) => error)
    await hubIsBack()
    expect(received).toEqual([])
    expect(await pressed).toBeInstanceOf(CommandNotSent)
  })

  it('is given up at its deadline when nobody noticed that the hub went', async () => {
    page = connect(hub.port, false)
    await page.client.hello.query()
    await hubGoes()
    await expect(page.press(30)).rejects.toThrow()
    await hubIsBack()
    expect(received).toEqual([])
  })

  it('is given up as soon as the page notices', async () => {
    page = connect(hub.port, false)
    await page.client.hello.query()
    await hubGoes()
    const pressed = page.press()
    reportSdkConnectionState('disconnected')
    await expect(pressed).rejects.toThrow()
    await hubIsBack()
    expect(received).toEqual([])
  })
})
