/**
 * When a fragment starts, from its own boxes. The converter keeps the film's timestamps, so this
 * time says which segment the fragment belongs to: no counting, nothing to drift.
 */

/** The picture's track, as the header of the stream declares it. */
export interface PictureTrack {
  readonly trackId: number
  readonly timescale: number
  /** Flags of a sample that states none of its own. */
  readonly defaultFlags: number
}

export interface FragmentTime {
  /** When the first picture of the fragment is SHOWN, in seconds of the film. */
  readonly startSec: number
  /** Whether that picture can be decoded without any other. */
  readonly key: boolean
}

interface Box {
  readonly type: string
  readonly body: DataView
}

const NOT_SYNC = 0x10000

function* boxes(data: DataView): Generator<Box> {
  let at = 0
  while (at + 8 <= data.byteLength) {
    const size32 = data.getUint32(at)
    const wide = size32 === 1
    if (wide && at + 16 > data.byteLength) return
    const size = wide
      ? Number(data.getBigUint64(at + 8))
      : size32 === 0
        ? data.byteLength - at
        : size32
    const head = wide ? 16 : 8
    if (size < head || at + size > data.byteLength) return
    const type = String.fromCharCode(...[4, 5, 6, 7].map((i) => data.getUint8(at + i)))
    yield {
      type,
      body: new DataView(data.buffer, data.byteOffset + at + head, size - head),
    }
    at += size
  }
}

const viewOf = (bytes: Uint8Array): DataView =>
  new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)

function child(data: DataView | null, ...path: readonly string[]): DataView | null {
  let at = data
  for (const type of path) {
    if (at === null) return null
    let found: DataView | null = null
    for (const box of boxes(at))
      if (box.type === type) {
        found = box.body
        break
      }
    at = found
  }
  return at
}

const all = (data: DataView | null, type: string): readonly DataView[] =>
  data === null ? [] : [...boxes(data)].filter((box) => box.type === type).map((box) => box.body)

const fourCc = (data: DataView, at: number): string =>
  String.fromCharCode(...[0, 1, 2, 3].map((i) => data.getUint8(at + i)))

/** The picture's track in a stream header; `null` when it declares none. */
export function pictureTrackOf(init: Uint8Array): PictureTrack | null {
  const moov = child(viewOf(init), 'moov')
  for (const trak of all(moov, 'trak')) {
    const tkhd = child(trak, 'tkhd')
    const mdhd = child(trak, 'mdia', 'mdhd')
    const hdlr = child(trak, 'mdia', 'hdlr')
    if (tkhd === null || mdhd === null || hdlr === null || fourCc(hdlr, 8) !== 'vide') continue
    const trackId = tkhd.getUint32(tkhd.getUint8(0) === 1 ? 20 : 12)
    const timescale = mdhd.getUint32(mdhd.getUint8(0) === 1 ? 20 : 12)
    if (timescale === 0) return null
    const trex = all(child(moov, 'mvex'), 'trex').find((entry) => entry.getUint32(4) === trackId)
    return { trackId, timescale, defaultFlags: trex?.getUint32(20) ?? 0 }
  }
  return null
}

/** `null`: the fragment carries no picture. Throws on a time no film has. */
export function fragmentTimeOf(fragment: Uint8Array, track: PictureTrack): FragmentTime | null {
  for (const traf of all(child(viewOf(fragment), 'moof'), 'traf')) {
    const tfhd = child(traf, 'tfhd')
    const tfdt = child(traf, 'tfdt')
    const trun = child(traf, 'trun')
    if (tfhd === null || tfhd.getUint32(4) !== track.trackId) continue
    if (tfdt === null || trun === null || trun.getUint32(4) === 0) return null

    const decodeTime = tfdt.getUint8(0) === 1 ? Number(tfdt.getBigUint64(4)) : tfdt.getUint32(4)
    if (!Number.isSafeInteger(decodeTime)) throw new Error('a fragment states an impossible time')

    const tfhdFlags = tfhd.getUint32(0) & 0xffffff
    // Each of these fields, when present, stands before the default flags.
    const before =
      (tfhdFlags & 0x1 ? 8 : 0) +
      (tfhdFlags & 0x2 ? 4 : 0) +
      (tfhdFlags & 0x8 ? 4 : 0) +
      (tfhdFlags & 0x10 ? 4 : 0)
    const defaultFlags = tfhdFlags & 0x20 ? tfhd.getUint32(8 + before) : track.defaultFlags

    const flags = trun.getUint32(0) & 0xffffff
    let at = 8 + (flags & 0x1 ? 4 : 0)
    const firstFlags = flags & 0x4 ? trun.getUint32(at) : null
    if (flags & 0x4) at += 4
    if (flags & 0x100) at += 4
    if (flags & 0x200) at += 4
    const ownFlags = flags & 0x400 ? trun.getUint32(at) : null
    if (flags & 0x400) at += 4
    const shownLater = flags & 0x800 ? trun.getInt32(at) : 0
    return {
      startSec: (decodeTime + shownLater) / track.timescale,
      key: ((firstFlags ?? ownFlags ?? defaultFlags) & NOT_SYNC) === 0,
    }
  }
  return null
}
