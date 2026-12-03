import * as net from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { RouteFront } from '../../egress/route-front.js'
import { directUpstream } from '../../egress/upstreams.js'

let front: RouteFront | undefined
afterEach(async () => {
  await front?.close()
  front = undefined
})

describe('RouteFront handshake timeout', () => {
  it('cuts a client that connects and never completes the handshake, logging it once', async () => {
    const debug: string[] = []
    front = new RouteFront({
      name: 'slow',
      upstream: () => directUpstream,
      decide: () => ({ allow: true }),
      logger: {
        debug: (m) => debug.push(m),
        info: () => undefined,
        warn: () => undefined,
        error: () => undefined,
      },
      handshakeTimeoutMs: 60,
    })
    const port = await front.listen()
    const socket = net.connect({ host: '127.0.0.1', port })
    socket.on('error', () => undefined)
    await new Promise<void>((r) => socket.once('connect', () => r()))
    socket.write(Buffer.from([5])) // starts SOCKS5, never finishes
    await new Promise<void>((r) => socket.once('close', () => r()))
    expect(debug.filter((m) => m.includes('handshake'))).toHaveLength(1)
    expect(debug).toHaveLength(1)
  })

  it('listen() is idempotent: the same port again', async () => {
    front = new RouteFront({
      name: 'p',
      upstream: () => directUpstream,
      decide: () => ({ allow: true }),
      logger: {
        debug: () => undefined,
        info: () => undefined,
        warn: () => undefined,
        error: () => undefined,
      },
    })
    const first = await front.listen()
    expect(await front.listen()).toBe(first)
  })
})
