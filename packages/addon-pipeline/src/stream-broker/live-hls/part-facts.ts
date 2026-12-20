/**
 * What the LL-HLS ring needs to know about one fMP4 unit, read off the muxer's own boxes
 * (planning#1359): the VIDEO track's duration in the fragment and whether the fragment starts on
 * a sync sample.
 *
 * `Fmp4BoxSplitter` deliberately never opens a `moof` (a duration computed there would be a
 * second opinion about a fact the muxer owns). A playlist cannot be written without both facts —
 * `EXTINF` / `EXT-X-PART:DURATION` need the duration and `INDEPENDENT=YES` / the segment boundary
 * need the sync flag — so they are read HERE, once, by the one consumer that needs them.
 *
 * Pure: bytes in, facts out. `null` means the unit does not carry what a part needs (no video
 * track in the init, a `moof` without a video `traf`, a `trun` with no durations anywhere): the
 * caller drops such a unit LOUDLY rather than guessing a duration.
 */

/** The video track of an initialisation segment. */
export interface HlsInitFacts {
  readonly videoTrackId: number
  /** Ticks per second of the video track's media time. */
  readonly timescale: number
}

export interface HlsPartFacts {
  readonly durationMs: number
  /** The first video sample is a sync sample: a player may START decoding here. */
  readonly independent: boolean
}

interface Box {
  readonly type: string
  /** Payload start (after the header) and end, as offsets into the buffer. */
  readonly start: number
  readonly end: number
}

const HEADER_BYTES = 8

function view(data: Uint8Array): DataView {
  return new DataView(data.buffer, data.byteOffset, data.byteLength)
}

/** The child boxes of `[start, end)`; stops at the first box that does not fit. */
function childBoxes(data: Uint8Array, start: number, end: number): readonly Box[] {
  const dv = view(data)
  const boxes: Box[] = []
  let at = start
  while (at + HEADER_BYTES <= end) {
    const size = dv.getUint32(at)
    // `size == 0` (to end) and `size == 1` (64-bit) never occur inside a unit the splitter cut:
    // it faults on both. A box this walker cannot size ends the walk.
    if (size < HEADER_BYTES || at + size > end) break
    const type = String.fromCharCode(
      data[at + 4] ?? 0,
      data[at + 5] ?? 0,
      data[at + 6] ?? 0,
      data[at + 7] ?? 0,
    )
    boxes.push({ type, start: at + HEADER_BYTES, end: at + size })
    at += size
  }
  return boxes
}

function child(data: Uint8Array, parent: Box, type: string): Box | null {
  return childBoxes(data, parent.start, parent.end).find((b) => b.type === type) ?? null
}

function top(data: Uint8Array, type: string): Box | null {
  return childBoxes(data, 0, data.length).find((b) => b.type === type) ?? null
}

/** `hdlr` handler type of a `trak`, the track id, and the media timescale. */
function readTrack(
  data: Uint8Array,
  trak: Box,
): { id: number; handler: string; timescale: number } | null {
  const dv = view(data)
  const tkhd = child(data, trak, 'tkhd')
  const mdia = child(data, trak, 'mdia')
  if (tkhd === null || mdia === null) return null
  const mdhd = child(data, mdia, 'mdhd')
  const hdlr = child(data, mdia, 'hdlr')
  if (mdhd === null || hdlr === null) return null
  const tkhdVersion = data[tkhd.start] ?? 0
  const idAt = tkhd.start + (tkhdVersion === 1 ? 4 + 8 + 8 : 4 + 4 + 4)
  const mdhdVersion = data[mdhd.start] ?? 0
  const scaleAt = mdhd.start + (mdhdVersion === 1 ? 4 + 8 + 8 : 4 + 4 + 4)
  if (idAt + 4 > tkhd.end || scaleAt + 4 > mdhd.end || hdlr.start + 12 > hdlr.end) return null
  const handlerAt = hdlr.start + 8
  const handler = String.fromCharCode(
    data[handlerAt] ?? 0,
    data[handlerAt + 1] ?? 0,
    data[handlerAt + 2] ?? 0,
    data[handlerAt + 3] ?? 0,
  )
  return { id: dv.getUint32(idAt), handler, timescale: dv.getUint32(scaleAt) }
}

/** The video track of an init segment, or `null` when it has none. */
export function readInitFacts(init: Uint8Array): HlsInitFacts | null {
  const moov = top(init, 'moov')
  if (moov === null) return null
  for (const trak of childBoxes(init, moov.start, moov.end)) {
    if (trak.type !== 'trak') continue
    const track = readTrack(init, trak)
    if (track !== null && track.handler === 'vide' && track.timescale > 0) {
      return { videoTrackId: track.id, timescale: track.timescale }
    }
  }
  return null
}

/** ISO 14496-12: `sample_is_non_sync_sample`. */
const NON_SYNC_SAMPLE = 0x0001_0000

const TFHD_BASE_DATA_OFFSET = 0x01
const TFHD_SAMPLE_DESCRIPTION = 0x02
const TFHD_DEFAULT_DURATION = 0x08
const TFHD_DEFAULT_SIZE = 0x10
const TFHD_DEFAULT_FLAGS = 0x20

const TRUN_DATA_OFFSET = 0x01
const TRUN_FIRST_SAMPLE_FLAGS = 0x04
const TRUN_SAMPLE_DURATION = 0x100
const TRUN_SAMPLE_SIZE = 0x200
const TRUN_SAMPLE_FLAGS = 0x400
const TRUN_SAMPLE_CTO = 0x800

interface TrackDefaults {
  readonly trackId: number
  readonly defaultDuration: number | null
  readonly defaultFlags: number | null
}

function readTfhd(data: Uint8Array, tfhd: Box): TrackDefaults | null {
  const dv = view(data)
  if (tfhd.start + 8 > tfhd.end) return null
  const flags = dv.getUint32(tfhd.start) & 0x00ff_ffff
  const trackId = dv.getUint32(tfhd.start + 4)
  let at = tfhd.start + 8
  if ((flags & TFHD_BASE_DATA_OFFSET) !== 0) at += 8
  if ((flags & TFHD_SAMPLE_DESCRIPTION) !== 0) at += 4
  let defaultDuration: number | null = null
  let defaultFlags: number | null = null
  if ((flags & TFHD_DEFAULT_DURATION) !== 0) {
    if (at + 4 > tfhd.end) return null
    defaultDuration = dv.getUint32(at)
    at += 4
  }
  if ((flags & TFHD_DEFAULT_SIZE) !== 0) at += 4
  if ((flags & TFHD_DEFAULT_FLAGS) !== 0) {
    if (at + 4 > tfhd.end) return null
    defaultFlags = dv.getUint32(at)
  }
  return { trackId, defaultDuration, defaultFlags }
}

interface TrunFacts {
  readonly ticks: number | null
  readonly firstSampleFlags: number | null
}

function readTrun(data: Uint8Array, trun: Box, defaults: TrackDefaults): TrunFacts | null {
  const dv = view(data)
  if (trun.start + 8 > trun.end) return null
  const flags = dv.getUint32(trun.start) & 0x00ff_ffff
  const count = dv.getUint32(trun.start + 4)
  let at = trun.start + 8
  if ((flags & TRUN_DATA_OFFSET) !== 0) at += 4
  let trunFirstFlags: number | null = null
  if ((flags & TRUN_FIRST_SAMPLE_FLAGS) !== 0) {
    if (at + 4 > trun.end) return null
    trunFirstFlags = dv.getUint32(at)
    at += 4
  }
  const perSampleBytes =
    ((flags & TRUN_SAMPLE_DURATION) !== 0 ? 4 : 0) +
    ((flags & TRUN_SAMPLE_SIZE) !== 0 ? 4 : 0) +
    ((flags & TRUN_SAMPLE_FLAGS) !== 0 ? 4 : 0) +
    ((flags & TRUN_SAMPLE_CTO) !== 0 ? 4 : 0)
  if (at + perSampleBytes * count > trun.end) return null

  let ticks = 0
  let firstFlags: number | null = trunFirstFlags
  for (let i = 0; i < count; i++) {
    let sampleAt = at + i * perSampleBytes
    if ((flags & TRUN_SAMPLE_DURATION) !== 0) {
      ticks += dv.getUint32(sampleAt)
      sampleAt += 4
    } else if (defaults.defaultDuration !== null) {
      ticks += defaults.defaultDuration
    } else {
      return { ticks: null, firstSampleFlags: firstFlags }
    }
    if ((flags & TRUN_SAMPLE_SIZE) !== 0) sampleAt += 4
    if (i === 0 && firstFlags === null && (flags & TRUN_SAMPLE_FLAGS) !== 0) {
      firstFlags = dv.getUint32(sampleAt)
    }
  }
  return { ticks, firstSampleFlags: firstFlags }
}

/**
 * Duration and independence of one `moof`+`mdat` unit, from its VIDEO `traf`.
 *
 * The first sample's flags are, in order: the `trun` first-sample-flags, the first per-sample
 * flags, the `tfhd` default. A fragment that states none of them is read as sync, which is the
 * ISO default (all flags zero).
 */
export function readPartFacts(fragment: Uint8Array, init: HlsInitFacts): HlsPartFacts | null {
  const moof = top(fragment, 'moof')
  if (moof === null) return null
  for (const traf of childBoxes(fragment, moof.start, moof.end)) {
    if (traf.type !== 'traf') continue
    const tfhdBox = child(fragment, traf, 'tfhd')
    if (tfhdBox === null) continue
    const defaults = readTfhd(fragment, tfhdBox)
    if (defaults === null || defaults.trackId !== init.videoTrackId) continue
    let ticks = 0
    let firstFlags: number | null = null
    let sawTrun = false
    for (const trun of childBoxes(fragment, traf.start, traf.end)) {
      if (trun.type !== 'trun') continue
      const facts = readTrun(fragment, trun, defaults)
      if (facts === null || facts.ticks === null) return null
      ticks += facts.ticks
      if (!sawTrun) firstFlags = facts.firstSampleFlags
      sawTrun = true
    }
    if (!sawTrun) return null
    const flags = firstFlags ?? defaults.defaultFlags ?? 0
    return {
      durationMs: (ticks * 1000) / init.timescale,
      independent: (flags & NON_SYNC_SAMPLE) === 0,
    }
  }
  return null
}
