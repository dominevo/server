/** What the RTSP client reports when a server refuses its first request (planning#1368). */
import net from 'node:net'
import { afterEach, expect, it } from 'vitest'
import { NativeRtspClient } from '../rtsp-client.js'

const SDP = 'v=0\r\nm=video 0 RTP/AVP 96\r\na=rtpmap:96 H264/90000\r\na=control:trackID=0\r\n'

type Answer = (method: string, cseq: string, socket: net.Socket) => void

let server: net.Server | undefined

async function serve(answer: Answer): Promise<string> {
  const listening = net.createServer((socket) => {
    socket.on('error', () => {})
    socket.on('data', (chunk) => {
      const request = chunk.toString('ascii')
      answer(request.split(' ')[0] ?? '', /CSeq: (\d+)/.exec(request)?.[1] ?? '0', socket)
    })
  })
  server = listening
  await new Promise<void>((resolve) => listening.listen(0, '127.0.0.1', resolve))
  const address = listening.address()
  if (address === null || typeof address === 'string') throw new Error('no port')
  return `rtsp://127.0.0.1:${address.port}/stream`
}

afterEach(async () => {
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()))
  server = undefined
})

it('names the status when the server refuses and hangs up, without waiting for a timeout', async () => {
  const url = await serve((_method, cseq, socket) => {
    socket.write(`RTSP/1.0 404 Not Found\r\nCSeq: ${cseq}\r\n\r\n`)
    socket.destroy()
  })
  const startedAt = performance.now()
  await expect(new NativeRtspClient({ url }, {}).connect()).rejects.toThrow('OPTIONS failed: 404')
  expect(performance.now() - startedAt).toBeLessThan(2_000)
})

it('still plays a camera that refuses OPTIONS and answers the rest', async () => {
  const url = await serve((method, cseq, socket) => {
    if (method === 'OPTIONS') {
      socket.write(`RTSP/1.0 404 Not Found\r\nCSeq: ${cseq}\r\n\r\n`)
      return
    }
    const body = method === 'DESCRIBE' ? SDP : ''
    socket.write(
      `RTSP/1.0 200 OK\r\nCSeq: ${cseq}\r\nSession: 1\r\nTransport: RTP/AVP/TCP;unicast;interleaved=0-1\r\nContent-Length: ${body.length}\r\n\r\n${body}`,
    )
  })
  const client = new NativeRtspClient({ url }, {})
  await client.connect()
  expect(client.getVideoTrack()?.codec.toUpperCase()).toBe('H264')
  client.destroy()
})
