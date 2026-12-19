/**
 * The shared JPEG child of the watch live plane names itself on its RTSP dial
 * (planning#1332). It used to dial with ffmpeg's default `Lavf/…` agent, so the
 * camera's client list showed an `unknown` row with an address and the watch plane
 * had no named client of its own.
 *
 * Disarm: drop the `-user_agent` pair from `buildJpegLiveArgs` and the dial reads `unknown`.
 */
import { parseConsumerUserAgent } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { isExternalRestreamClient } from '../../live-viewers.js'
import { attributeRestreamClient } from '../../rtsp/restream-attribution.js'
import { buildJpegLiveArgs } from '../jpeg-frame-child.js'

const ARGS = { sourceUrl: 'rtsp://127.0.0.1:8554/cam-7', width: 320, fps: 2 }

function userAgentOf(argv: readonly string[]): string | null {
  const at = argv.indexOf('-user_agent')
  return at < 0 ? null : (argv[at + 1] ?? null)
}

describe('the watch live JPEG child dial', () => {
  it('declares itself a jpeg-watch consumer, before the input it is meant for', () => {
    const argv = buildJpegLiveArgs(ARGS)
    const ua = userAgentOf(argv)
    expect(ua).not.toBeNull()
    expect(parseConsumerUserAgent(ua)?.kind).toBe('jpeg-watch')
    expect(argv.indexOf('-user_agent')).toBeLessThan(argv.indexOf('-i'))
  })

  it('is named jpeg-watch on the client list, not unknown', () => {
    const attribution = attributeRestreamClient({
      userAgent: userAgentOf(buildJpegLiveArgs(ARGS)),
      remoteAddr: '127.0.0.1:50122',
      intent: null,
      muted: false,
    })
    expect(attribution.kind).toBe('jpeg-watch')
  })

  it('is still no external viewer: the sessions are the viewers, never the child (no double count)', () => {
    expect(
      isExternalRestreamClient({
        playing: true,
        userAgent: userAgentOf(buildJpegLiveArgs(ARGS)),
        remoteAddr: '127.0.0.1:50122',
        muted: false,
        intent: null,
      }),
    ).toBe(false)
  })
})
