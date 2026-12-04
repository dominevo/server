/** The audio probe reads the restream's own SDP. */
import { createServer, type Server } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { headerOf, RtspParser, serialize } from '../parser.js'
import { describeHasAudio } from '../describe-probe.js'

const servers: Server[] = []
afterEach(async () => {
  for (const server of servers.splice(0)) await new Promise<void>((r) => server.close(() => r()))
})

async function restream(sdp: string): Promise<number> {
  const server = createServer((socket) => {
    const parser = new RtspParser()
    socket.on('error', () => undefined)
    socket.on('data', (chunk: Buffer) => {
      for (const unit of parser.push(chunk)) {
        if (unit.kind !== 'message') continue
        socket.write(
          serialize({
            startLine: 'RTSP/1.0 200 OK',
            headers: [['CSeq', headerOf(unit, 'CSeq') ?? '1']],
            body: Buffer.from(sdp),
          }),
        )
      }
    })
  })
  servers.push(server)
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const address = server.address()
  return typeof address === 'object' && address !== null ? address.port : 0
}

describe('describeHasAudio', () => {
  it('is true when the SDP offers an audio track', async () => {
    const port = await restream('v=0\r\nm=video 0 RTP/AVP 96\r\nm=audio 0 RTP/AVP 97\r\n')
    expect(await describeHasAudio(`rtsp://127.0.0.1:${port}/11/high`)).toBe(true)
  })

  it('is false for a video-only SDP and for an unreachable restream', async () => {
    const port = await restream('v=0\r\nm=video 0 RTP/AVP 96\r\n')
    expect(await describeHasAudio(`rtsp://127.0.0.1:${port}/11/high`)).toBe(false)
    expect(await describeHasAudio('rtsp://127.0.0.1:1/x', 300)).toBe(false)
  })
})
