import { createServer, type Server } from 'node:http'
import net from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'

import { writeBodyWithDrain, type DrainOutcome } from '../write-with-drain.js'

let server: Server | null = null

afterEach(async () => {
  const closing = server
  server = null
  if (closing === null) return
  closing.closeAllConnections()
  await new Promise<void>((resolve) => closing.close(() => resolve()))
})

async function serveBody(
  size: number,
  deadlineMs: number,
): Promise<{ port: number; outcome: Promise<DrainOutcome> }> {
  let settle: (outcome: DrainOutcome) => void = () => undefined
  const outcome = new Promise<DrainOutcome>((resolve) => {
    settle = resolve
  })
  server = createServer((_req, res) => {
    res.writeHead(200, { 'Content-Length': String(size) })
    void writeBodyWithDrain(res, new Uint8Array(size), { deadlineMs }).then(settle)
  })
  await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('no port')
  return { port: address.port, outcome }
}

describe('writeBodyWithDrain', () => {
  it('delivers a whole body to a peer that reads', async () => {
    const { port, outcome } = await serveBody(8 * 1024 * 1024, 5_000)
    const response = await fetch(`http://127.0.0.1:${String(port)}/`)
    const body = await response.arrayBuffer()
    expect(body.byteLength).toBe(8 * 1024 * 1024)
    expect(await outcome).toBe('sent')
  })

  it('cuts a peer that never drains instead of holding the body in memory (D447)', async () => {
    const { port, outcome } = await serveBody(96 * 1024 * 1024, 200)
    const socket = net.connect(port, '127.0.0.1')
    socket.write('GET / HTTP/1.1\r\nHost: x\r\n\r\n')
    socket.pause()
    expect(await outcome).toBe('cut')
    socket.destroy()
  })

  it('reports a peer that left as closed, not cut', async () => {
    const { port, outcome } = await serveBody(96 * 1024 * 1024, 5_000)
    const socket = net.connect(port, '127.0.0.1')
    socket.write('GET / HTTP/1.1\r\nHost: x\r\n\r\n')
    socket.pause()
    setTimeout(() => socket.destroy(), 100)
    expect(await outcome).toBe('closed')
  })
})
