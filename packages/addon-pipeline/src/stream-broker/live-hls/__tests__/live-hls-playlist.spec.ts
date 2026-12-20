import { describe, expect, it } from 'vitest'

import { parseLiveHlsMediaPath } from '@dominevo/types'
import { buildLiveHlsPlaylist } from '../live-hls-playlist.js'
import { LiveHlsRing } from '../live-hls-ring.js'

const OPTIONS = {
  maxSegments: 3,
  maxBytes: 24 * 1024 * 1024,
  maxOpenSegmentBytes: 12 * 1024 * 1024,
}
const TOKEN = 'A'.repeat(43)

function ringWith(parts: readonly (readonly [number, boolean])[]): LiveHlsRing {
  const ring = new LiveHlsRing(OPTIONS)
  for (const [durationMs, independent] of parts) {
    ring.addPart(new Uint8Array(4), { durationMs, independent })
  }
  return ring
}

describe('buildLiveHlsPlaylist', () => {
  it('is null until a part exists', () => {
    expect(
      buildLiveHlsPlaylist({
        segments: [],
        partTargetMs: 250,
        longestSegmentMs: 0,
      }),
    ).toBeNull()
  })

  it('writes the LL-HLS header, the open segment parts, and a hint for the next part', () => {
    const ring = ringWith([
      [250, true],
      [250, false],
    ])
    const text = buildLiveHlsPlaylist({
      segments: ring.snapshot(),
      partTargetMs: 250,
      longestSegmentMs: ring.longestSegmentMs,
    })
    expect(text).toBe(
      [
        '#EXTM3U',
        '#EXT-X-VERSION:9',
        '#EXT-X-TARGETDURATION:1',
        '#EXT-X-PART-INF:PART-TARGET=0.250',
        '#EXT-X-SERVER-CONTROL:CAN-BLOCK-RELOAD=YES,PART-HOLD-BACK=0.750',
        '#EXT-X-MEDIA-SEQUENCE:0',
        '#EXT-X-INDEPENDENT-SEGMENTS',
        '#EXT-X-MAP:URI="init.mp4"',
        '#EXT-X-PART:DURATION=0.250,URI="part-0.0.m4s",INDEPENDENT=YES',
        '#EXT-X-PART:DURATION=0.250,URI="part-0.1.m4s"',
        '#EXT-X-PRELOAD-HINT:TYPE=PART,URI="part-0.2.m4s"',
        '',
      ].join('\n'),
    )
  })

  it('lists a complete segment with EXTINF, and numbers the sequence from the OLDEST retained', () => {
    const ring = new LiveHlsRing({ ...OPTIONS, maxSegments: 1 })
    for (let s = 0; s < 3; s++) {
      ring.addPart(new Uint8Array(4), { durationMs: 1500, independent: true })
      ring.addPart(new Uint8Array(4), { durationMs: 1500, independent: false })
    }
    const text = buildLiveHlsPlaylist({
      segments: ring.snapshot(),
      partTargetMs: 250,
      longestSegmentMs: ring.longestSegmentMs,
    })
    expect(text).toContain('#EXT-X-MEDIA-SEQUENCE:1')
    expect(text).toContain('#EXTINF:3.000,\nseg-1.m4s')
    expect(text).not.toContain('seg-2.m4s')
    expect(text).toContain('#EXT-X-TARGETDURATION:3')
    expect(text).toContain('#EXT-X-PRELOAD-HINT:TYPE=PART,URI="part-2.2.m4s"')
  })

  it('stops listing parts for segments older than the newest three', () => {
    const ring = new LiveHlsRing({ ...OPTIONS, maxSegments: 5 })
    for (let s = 0; s < 5; s++)
      ring.addPart(new Uint8Array(4), { durationMs: 1000, independent: true })
    const text =
      buildLiveHlsPlaylist({
        segments: ring.snapshot(),
        partTargetMs: 250,
        longestSegmentMs: ring.longestSegmentMs,
      }) ?? ''
    expect(text).not.toContain('part-0.0.m4s')
    expect(text).not.toContain('part-1.0.m4s')
    expect(text).toContain('part-2.0.m4s')
    expect(text).toContain('seg-0.m4s')
  })

  it('raises PART-TARGET to the longest part written, as the spec requires', () => {
    const ring = ringWith([[310, true]])
    const text = buildLiveHlsPlaylist({
      segments: ring.snapshot(),
      partTargetMs: 250,
      longestSegmentMs: ring.longestSegmentMs,
    })
    expect(text).toContain('PART-TARGET=0.310')
    expect(text).toContain('PART-HOLD-BACK=0.930')
  })

  it('writes only names the media path parser accepts', () => {
    const ring = ringWith([
      [250, true],
      [250, true],
    ])
    const text =
      buildLiveHlsPlaylist({
        segments: ring.snapshot(),
        partTargetMs: 250,
        longestSegmentMs: ring.longestSegmentMs,
      }) ?? ''
    const uris = [...text.matchAll(/URI="([^"]+)"/g), ...text.matchAll(/^(seg-.+)$/gm)].map(
      (m) => m[1] ?? '',
    )
    expect(uris.length).toBeGreaterThan(3)
    for (const uri of uris) {
      expect(parseLiveHlsMediaPath(`/7/${TOKEN}/${uri}`), uri).not.toBeNull()
    }
  })

  it('never lowers TARGETDURATION when the longest segment is evicted', () => {
    const ring = new LiveHlsRing({ ...OPTIONS, maxSegments: 1 })
    // One 4 s segment, then 1 s segments until it is gone.
    ring.addPart(new Uint8Array(4), { durationMs: 4000, independent: true })
    for (let s = 0; s < 4; s++) {
      ring.addPart(new Uint8Array(4), { durationMs: 1000, independent: true })
    }
    expect(ring.snapshot().some((seg) => seg.msn === 0)).toBe(false)
    const text = buildLiveHlsPlaylist({
      segments: ring.snapshot(),
      partTargetMs: 250,
      longestSegmentMs: ring.longestSegmentMs,
    })
    expect(text).toContain('#EXT-X-TARGETDURATION:4')
  })
})
