import { createServer, type Server } from 'node:http'
import {
  CALLER_DEVICE_BINDING_HEADER,
  WALKIE_FRAME_BYTES,
  WalkieControlSchema,
  type WalkieControl,
} from '@dominevo/types'
import { afterEach, describe, expect, it } from 'vitest'
import WebSocket from 'ws'
import { createWalkieUpgradeHandler } from '../walkie/walkie-plane.js'
import { WalkieSessions } from '../walkie/walkie-sessions.js'
import { spyLogger } from './push-test-support.js'

const SENDER = 1
const RECEIVER = 2

let server: Server | null = null
const clients: WebSocket[] = []
afterEach(async () => {
  for (const client of clients.splice(0)) client.terminate()
  await new Promise<void>((resolve) => (server === null ? resolve() : server.close(() => resolve())))
  server = null
})

async function world() {
  const sessions = new WalkieSessions({
    now: () => Date.now(),
    newId: () => 'sess',
    logger: spyLogger(),
  })
  const opened = sessions.open({
    sender: { deviceId: SENDER, name: 'Phone' },
    target: { kind: 'device', deviceId: RECEIVER },
    receivers: [RECEIVER],
  })
  if (opened.kind !== 'opened') throw new Error('floor')
  sessions.issueListenToken('sess', RECEIVER, 'lt-1')
  const upgrade = createWalkieUpgradeHandler({ logger: spyLogger(), sessions })
  server = createServer()
  server.on('upgrade', (req, socket, head) => void upgrade(req, socket, head))
  await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('no port')
  const connect = (path: string, binding: number | null) => {
    const ws = new WebSocket(`ws://127.0.0.1:${address.port}${path}`, {
      headers: binding === null ? {} : { [CALLER_DEVICE_BINDING_HEADER]: String(binding) },
    })
    clients.push(ws)
    return ws
  }
  return { sessions, connect }
}

function outcome(ws: WebSocket): Promise<'open' | number> {
  return new Promise((resolve) => {
    ws.once('open', () => resolve('open'))
    ws.once('unexpected-response', (_req, res) => resolve(res.statusCode ?? 0))
    ws.once('error', () => undefined)
  })
}

describe('walkie plane', () => {
  it('refuses a socket with no device binding, a stranger sender, and an unknown session', async () => {
    const { connect } = await world()
    expect(await outcome(connect('/sess/send', null))).toBe(403)
    expect(await outcome(connect('/sess/send', 99))).toBe(403)
    expect(await outcome(connect('/nope/send', SENDER))).toBe(404)
  })

  it('carries frames from the sender to the listener: hello, replay, live, ended', async () => {
    const { connect, sessions } = await world()
    sessions.pushFrame('sess', Buffer.alloc(WALKIE_FRAME_BYTES, 1))
    const listener = connect('/sess/listen?lt=lt-1', RECEIVER)
    const received: (WalkieControl | number)[] = []
    listener.on('message', (data: Buffer, isBinary: boolean) => {
      received.push(isBinary ? data.length : WalkieControlSchema.parse(JSON.parse(data.toString())))
    })
    expect(await outcome(listener)).toBe('open')
    const sender = connect('/sess/send', SENDER)
    expect(await outcome(sender)).toBe('open')
    await new Promise((resolve) => setTimeout(resolve, 50))
    sender.send(Buffer.alloc(WALKIE_FRAME_BYTES, 2))
    await new Promise((resolve) => setTimeout(resolve, 50))
    sender.send(JSON.stringify({ t: 'end' }))
    await new Promise<void>((resolve) => listener.once('close', () => resolve()))
    expect(received).toEqual([
      {
        t: 'hello',
        codec: 'g711-ulaw-8k',
        frameMs: 20,
        replay: 1,
        from: { deviceId: SENDER, name: 'Phone' },
      },
      WALKIE_FRAME_BYTES,
      WALKIE_FRAME_BYTES,
      { t: 'ended', reason: 'released' },
    ])
  })

  it('refuses a second send socket for the same session (409) and keeps the first one alive', async () => {
    const { connect, sessions } = await world()
    const first = connect('/sess/send', SENDER)
    expect(await outcome(first)).toBe('open')
    expect(await outcome(connect('/sess/send', SENDER))).toBe(409)
    expect(sessions.endReason('sess')).toBeNull()
  })

  it('a listen token works once: the second socket with it is refused', async () => {
    const { connect } = await world()
    const first = connect('/sess/listen?lt=lt-1', RECEIVER)
    expect(await outcome(first)).toBe('open')
    expect(await outcome(connect('/sess/listen?lt=lt-1', RECEIVER))).toBe(403)
  })

  it("a token is useless to a device it was not issued to", async () => {
    const { connect } = await world()
    expect(await outcome(connect('/sess/listen?lt=lt-1', 77))).toBe(403)
  })

  it('closing the sender socket gives the floor back', async () => {
    const { connect, sessions } = await world()
    const sender = connect('/sess/send', SENDER)
    await outcome(sender)
    sender.close()
    await new Promise((resolve) => setTimeout(resolve, 80))
    expect(sessions.endReason('sess')).toBe('released')
  })
})
