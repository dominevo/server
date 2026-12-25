import { createServer, get, type Server, type ServerResponse } from 'node:http'
import { afterEach, describe, expect, it } from 'vitest'
import { sendBody, sendFile, type SendOutcome } from '../write-with-drain.js'

const FILE_BYTES = 200 * 1024 * 1024

/** A file of zeros that counts what was read from it. */
const zeros = (bytes: number) => {
  const file = {
    taken: 0,
    read: async (buffer: Buffer, offset: number, length: number, position: number) => {
      const bytesRead = Math.max(0, Math.min(length, bytes - position))
      buffer.fill(0, offset, offset + bytesRead)
      file.taken += bytesRead
      return { bytesRead, buffer }
    },
  }
  return file
}

describe('a body written as fast as it is taken', () => {
  let server: Server | null = null
  afterEach(() => {
    server?.closeAllConnections()
    server?.close()
  })

  const serve = async (
    answer: (res: ServerResponse) => Promise<SendOutcome>,
  ): Promise<{ readonly url: string; readonly outcome: Promise<SendOutcome> }> => {
    let settle: (outcome: Promise<SendOutcome>) => void = () => undefined
    const outcome = new Promise<SendOutcome>((resolve) => {
      settle = resolve
    })
    const listening = createServer((_req, res) => settle(answer(res)))
    server = listening
    await new Promise<void>((done) => listening.listen(0, '127.0.0.1', done))
    const address = listening.address()
    const port = typeof address === 'object' && address !== null ? address.port : 0
    return { url: `http://127.0.0.1:${String(port)}/`, outcome }
  }

  it('a player that stops taking bytes stops the reading, and is cut', async () => {
    const file = zeros(FILE_BYTES)
    const { url, outcome } = await serve((res) => sendFile(res, file, FILE_BYTES, 200))
    const request = get(url, (res) => res.pause())
    request.on('error', () => undefined)
    expect(await outcome).toBe('cut')
    expect(file.taken).toBeLessThan(FILE_BYTES / 4)
    request.destroy()
  })

  it('a player that takes them gets every one', async () => {
    const file = zeros(3_000_000)
    const { url, outcome } = await serve((res) => sendFile(res, file, 3_000_000, 5_000))
    expect((await (await fetch(url)).arrayBuffer()).byteLength).toBe(3_000_000)
    expect(await outcome).toBe('sent')
  })

  it('a player that leaves is closed, and a file shorter than promised breaks the answer', async () => {
    const left = await serve((res) => sendFile(res, zeros(FILE_BYTES), FILE_BYTES, 5_000))
    const request = get(left.url, (res) => res.once('data', () => request.destroy()))
    request.on('error', () => undefined)
    expect(await left.outcome).toBe('closed')
    server?.close()

    const short = await serve((res) => {
      res.writeHead(200, { 'Content-Length': '1000' })
      return sendFile(res, zeros(10), 1000, 5_000)
    })
    await expect(fetch(short.url).then((res) => res.arrayBuffer())).rejects.toThrow()
    expect(await short.outcome).toBe('closed')
  })

  it('a body in memory is sent', async () => {
    const { url, outcome } = await serve((res) => sendBody(res, 'hello', 1_000))
    expect(await (await fetch(url)).text()).toBe('hello')
    expect(await outcome).toBe('sent')
  })
})
