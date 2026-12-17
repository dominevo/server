/** The sliding live playlist of one camera's audio (planning#1282 P3e-2). */
import type { AudioSegment } from './adts-segmenter.js'

/** Newest `windowSize` segments in order; `seq` is monotonic across the camera's life. */
export class SegmentWindow {
  private segments: AudioSegment[] = []

  constructor(private readonly windowSize: number) {}

  add(segment: AudioSegment): void {
    this.segments.push(segment)
    if (this.segments.length > this.windowSize) this.segments.shift()
  }

  get(seq: number): AudioSegment | null {
    return this.segments.find((s) => s.seq === seq) ?? null
  }

  list(): readonly AudioSegment[] {
    return this.segments
  }

  clear(): void {
    this.segments = []
  }
}

/** `null` until the first segment exists: a client is told to wait, not handed an empty playlist. */
export function renderAudioPlaylist(segments: readonly AudioSegment[]): string | null {
  const first = segments[0]
  if (first === undefined) return null
  const longest = Math.max(...segments.map((s) => s.durationMs))
  const lines = [
    '#EXTM3U',
    '#EXT-X-VERSION:3',
    `#EXT-X-TARGETDURATION:${String(Math.max(1, Math.round(longest / 1000)))}`,
    `#EXT-X-MEDIA-SEQUENCE:${String(first.seq)}`,
    '#EXT-X-INDEPENDENT-SEGMENTS',
  ]
  for (const s of segments) {
    lines.push(`#EXTINF:${(s.durationMs / 1000).toFixed(3)},`, `seg-${String(s.seq)}.aac`)
  }
  return `${lines.join('\n')}\n`
}
