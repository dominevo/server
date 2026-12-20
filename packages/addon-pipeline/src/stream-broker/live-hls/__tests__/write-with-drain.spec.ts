import { createServer, type Server, type ServerResponse } from 'node:http'
import net from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { writeBodyWithDrain, type DrainOutcome } from '../write-with-drain.js'

let server: Server | null = null

/** Sums the bytes a response handed to its socket, so a spec can see backpressure hold them back. */
function countWritten(res: ServerResponse): () => number {
  let total = 0
  const original = res.write.bind(res)
  vi.spyOn(res, 'write').mockImplementation((...args: Parameters<ServerResponse['write']>) => {
    const chunk = args[0]
    total += typeof chunk === 'string' ? Buffer.byteLength(chunk) : chunk.byteLength
    return original(...args)
  })
  return () => total
}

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
): Promise<{ port: number; outcome: Promise<DrainOutcome>; written: () => number }> {
  let settle: (outcome: DrainOutcome) => void = () => undefined
  const outcome = new Promise<DrainOutcome>((resolve) => {
    settle = resolve
  })
  let written: () => number = () => 0
  server = createServer((_req, res) => {
    written = countWritten(res)
    res.writeHead(200, { 'Content-Length': String(size) })
    void writeBodyWithDrain(res, new Uint8Array(size), { deadlineMs }).then(settle)
  })
  await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('no port')
  return { port: address.port, outcome, written: () => written() }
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
    const { port, outcome, written } = await serveBody(96 * 1024 * 1024, 200)
    const socket = net.connect(port, '127.0.0.1')
    socket.write('GET / HTTP/1.1\r\nHost: x\r\n\r\n')
    socket.pause()
    expect(await outcome).toBe('cut')
    // The drain wait is what stops the writes: without it all 96 MiB would have been handed over.
    expect(written()).toBeLessThan(24 * 1024 * 1024)
    expect(written()).toBeGreaterThan(0)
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
