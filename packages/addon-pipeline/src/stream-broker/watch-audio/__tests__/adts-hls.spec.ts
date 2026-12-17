import { describe, expect, it } from 'vitest'

import { AdtsSegmenter, type AudioSegment } from '../adts-segmenter.js'
import { renderAudioPlaylist, SegmentWindow } from '../audio-playlist.js'
import { adtsFrame } from './adts-fixture.js'

function collect(targetMs = 1000): { segments: AudioSegment[]; seg: AdtsSegmenter } {
  const segments: AudioSegment[] = []
  return { segments, seg: new AdtsSegmenter({ targetMs, onSegment: (s) => segments.push(s) }) }
}

describe('AdtsSegmenter', () => {
  it('cuts ~1 s segments from frames split at arbitrary byte boundaries', () => {
    const { segments, seg } = collect()
    const stream = Buffer.concat(Array.from({ length: 33 }, () => adtsFrame()))
    for (let i = 0; i < stream.length; i += 13) seg.push(stream.subarray(i, i + 13))
    // 16 kHz: 64 ms per frame, 16 frames = 1024 ms.
    expect(segments.map((s) => s.seq)).toEqual([0, 1])
    expect(segments.every((s) => s.durationMs === 1024)).toBe(true)
  })

  it('opens every segment with the ID3 transportStreamTimestamp tag, monotonic in 90 kHz ticks', () => {
    const { segments, seg } = collect()
    seg.push(Buffer.concat(Array.from({ length: 32 }, () => adtsFrame())))
    const stamp = (s: AudioSegment): bigint => {
      expect(s.data.subarray(0, 3).toString('latin1')).toBe('ID3')
      expect(s.data.includes('com.apple.streaming.transportStreamTimestamp')).toBe(true)
      const tagSize =
        10 +
        (((s.data[6] ?? 0) << 21) |
          ((s.data[7] ?? 0) << 14) |
          ((s.data[8] ?? 0) << 7) |
          (s.data[9] ?? 0))
      return s.data.readBigUInt64BE(tagSize - 8)
    }
    expect(stamp(segments[0] as AudioSegment)).toBe(0n)
    expect(stamp(segments[1] as AudioSegment)).toBe(BigInt(16 * 5760))
  })

  it('keeps the sequence and the clock when a half-built segment is discarded', () => {
    const { segments, seg } = collect()
    seg.push(Buffer.concat(Array.from({ length: 5 }, () => adtsFrame())))
    seg.discardPartial()
    seg.push(Buffer.concat(Array.from({ length: 16 }, () => adtsFrame())))
    expect(segments).toHaveLength(1)
    expect(segments[0]?.seq).toBe(0)
  })

  it('resynchronises over garbage', () => {
    const { segments, seg } = collect()
    seg.push(
      Buffer.concat([Buffer.from([1, 2, 3]), ...Array.from({ length: 16 }, () => adtsFrame())]),
    )
    expect(segments).toHaveLength(1)
  })
})

describe('audio playlist', () => {
  const seg = (seq: number): AudioSegment => ({ seq, durationMs: 1024, data: Buffer.alloc(1) })

  it('is null until a segment exists', () => {
    expect(renderAudioPlaylist([])).toBeNull()
  })

  it('slides a window of 5, with a monotonic sequence, target 1 and no ENDLIST', () => {
    const w = new SegmentWindow(5)
    for (let i = 0; i < 8; i += 1) w.add(seg(i))
    const text = renderAudioPlaylist(w.list()) ?? ''
    expect(text).toContain('#EXT-X-VERSION:3')
    expect(text).toContain('#EXT-X-TARGETDURATION:1\n')
    expect(text).toContain('#EXT-X-MEDIA-SEQUENCE:3\n')
    expect(text).toContain('#EXT-X-INDEPENDENT-SEGMENTS')
    expect(text).not.toContain('ENDLIST')
    expect(text.match(/#EXTINF:1\.024,/g)).toHaveLength(5)
    expect(text).toContain('seg-3.aac')
    expect(text).toContain('seg-7.aac')
    expect(text).not.toContain('seg-2.aac')
    expect(w.get(2)).toBeNull()
    expect(w.get(7)?.seq).toBe(7)
  })
})
