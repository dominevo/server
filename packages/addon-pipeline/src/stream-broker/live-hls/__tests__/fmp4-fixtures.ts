/** Synthetic fMP4 units for the LL-HLS specs: the boxes `part-facts.ts` reads, nothing more. */

function u32(value: number): number[] {
  return [(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff]
}

function ascii(type: string): number[] {
  return [...type].map((c) => c.charCodeAt(0))
}

export function box(type: string, ...payload: readonly (readonly number[])[]): Uint8Array {
  const body = payload.flat()
  return Uint8Array.from([...u32(8 + body.length), ...ascii(type), ...body])
}

function track(id: number, handler: string, timescale: number): Uint8Array {
  const tkhd = box('tkhd', u32(0), u32(0), u32(0), u32(id), u32(0))
  const mdhd = box('mdhd', u32(0), u32(0), u32(0), u32(timescale), u32(0), u32(0))
  const hdlr = box('hdlr', u32(0), u32(0), ascii(handler), u32(0), u32(0), u32(0), [0])
  return box('trak', [...tkhd], [...box('mdia', [...mdhd], [...hdlr])])
}

/** `ftyp` + `moov` with an audio track FIRST, so a reader that takes track 1 reads the wrong one. */
export function initSegment(opts: { videoTrackId: number; timescale: number }): Uint8Array {
  const ftyp = box('ftyp', ascii('isom'), u32(0))
  const moov = box(
    'moov',
    [...track(1, 'soun', 48_000)],
    [...track(opts.videoTrackId, 'vide', opts.timescale)],
  )
  return Uint8Array.from([...ftyp, ...moov])
}

export const SYNC = 0x0200_0000
export const NON_SYNC = 0x0101_0000

export interface FragmentSpec {
  readonly videoTrackId: number
  /** Per-video-sample durations in ticks. */
  readonly durations: readonly number[]
  /** The first sample's flags, carried as the trun first-sample-flags. */
  readonly firstFlags: number
  /** Put the durations in the `tfhd` default instead of the `trun`. */
  readonly durationInTfhd?: number
}

export function fragment(spec: FragmentSpec): Uint8Array {
  const audioTraf = box(
    'traf',
    [...box('tfhd', u32(0x20), u32(1), u32(NON_SYNC))],
    [...box('trun', u32(0x100), u32(1), u32(1024))],
  )
  const tfhdFlags = spec.durationInTfhd === undefined ? 0 : 0x08
  const tfhd = box(
    'tfhd',
    u32(tfhdFlags),
    u32(spec.videoTrackId),
    spec.durationInTfhd === undefined ? [] : u32(spec.durationInTfhd),
  )
  const perSample = spec.durationInTfhd === undefined
  const trunFlags = 0x04 | (perSample ? 0x100 : 0)
  const trun = box(
    'trun',
    u32(trunFlags),
    u32(spec.durations.length),
    u32(spec.firstFlags),
    perSample ? spec.durations.flatMap((d) => u32(d)) : [],
  )
  const videoTraf = box('traf', [...tfhd], [...trun])
  const moof = box('moof', [...box('mfhd', u32(0), u32(1))], [...audioTraf], [...videoTraf])
  const mdat = box('mdat', [1, 2, 3, 4])
  return Uint8Array.from([...moof, ...mdat])
}
