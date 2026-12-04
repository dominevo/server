/**
 * Does the restream carry an audio track? Ask it: an RTSP DESCRIBE, and a `m=audio` line in the
 * SDP answers. Bounded, and any failure reads as "no audio" — the device then simply does not
 * advertise camera-to-NVR audio.
 */
import { connect } from 'node:net'
import { headerOf, RtspParser, serialize } from './parser.js'

const DEFAULT_BUDGET_MS = 3_000
const DEFAULT_RTSP_PORT = 554

export function describeHasAudio(rtspUrl: string, budgetMs = DEFAULT_BUDGET_MS): Promise<boolean> {
  return new Promise((resolve) => {
    let url: URL
    try {
      url = new URL(rtspUrl)
    } catch {
      resolve(false)
      return
    }
    const parser = new RtspParser()
    const socket = connect(Number(url.port || DEFAULT_RTSP_PORT), url.hostname)
    const done = (answer: boolean): void => {
      clearTimeout(timer)
      socket.destroy()
      resolve(answer)
    }
    const timer = setTimeout(() => done(false), budgetMs)
    socket.once('error', () => done(false))
    socket.once('connect', () => {
      socket.write(
        serialize({
          startLine: `DESCRIBE ${rtspUrl} RTSP/1.0`,
          headers: [
            ['CSeq', '1'],
            ['Accept', 'application/sdp'],
          ],
          body: Buffer.alloc(0),
        }),
      )
    })
    socket.on('data', (chunk: Buffer) => {
      try {
        for (const unit of parser.push(chunk)) {
          if (unit.kind !== 'message') continue
          const sdp = unit.body.toString('utf8')
          const ok = unit.startLine.includes(' 200') && headerOf(unit, 'CSeq') !== undefined
          done(ok && /^m=audio /m.test(sdp))
          return
        }
      } catch {
        done(false)
      }
    })
  })
}
