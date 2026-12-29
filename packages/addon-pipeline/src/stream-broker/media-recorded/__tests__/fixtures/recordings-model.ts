import {
  PARAMETER_SETS,
  pictureOf,
} from '../../../media-session/__tests__/fixtures/synthetic-camera.js'
import type { GopVideoCodec } from '../../../stream-broker/gop-attach/picture-head.js'
import type { LocateResult } from '../../../recorded/recorded-feeder.js'
import type { RecordedAccess } from '../../../recorded/recorded-reading.js'
import type { AccessUnit } from '../../../recorded/segment-demux.js'

export const SEGMENT_MS = 8_000
export const GOP_MS = 2_000
export const STEP_MS = 40
/** A moment at which a segment starts. */
export const T0 = 1_700_000_000_000

/** Footage of one quality between two moments. */
export interface Footage {
  readonly profile: string
  readonly from: number
  readonly to: number
  readonly codec?: GopVideoCodec
  readonly sets?: readonly Buffer[]
  readonly pictureBytes?: number
}

export interface ReadOf {
  readonly profile: string
  readonly startMs: number
  readonly durMs: number
}

const startOf = (ms: number, unit: number): number => Math.floor(ms / unit) * unit

const START_CODE = Buffer.from([0, 0, 0, 1])

const h265Picture = (keyframe: boolean, bytes: number, sets: readonly Buffer[]): Buffer => {
  const slice = Buffer.alloc(Math.max(bytes, 8), 0xa5)
  slice[0] = keyframe ? 0x26 : 0x02
  slice[1] = 0x01
  return Buffer.concat((keyframe ? [...sets, slice] : [slice]).flatMap((nal) => [START_CODE, nal]))
}

/** A recorder with this footage. It says what was read of it, and answers when the spec wants. */
export class RecordingsModel {
  readonly reads: ReadOf[] = []
  readonly located: { readonly profile: string; readonly epochMs: number }[] = []
  /** Reads at work now, and the most there ever were. */
  atWork = 0
  mostAtWork = 0
  /** What a read or a lookup waits for. */
  readMs = 0
  locateMs: (epochMs: number) => number = () => 0
  fails = false

  constructor(public footage: readonly Footage[]) {}

  readonly access: RecordedAccess = {
    locate: async ({ profile, epochMs }) => {
      this.located.push({ profile, epochMs })
      const ms = this.locateMs(epochMs)
      if (ms > 0) await new Promise((done) => setTimeout(done, ms))
      return this.locate(profile, epochMs)
    },
    readBytes: ({ profile, startMs }) => this.read(profile, startMs, SEGMENT_MS),
    readGop: async ({ profile, epochMs }) => {
      const gopStartMs = startOf(epochMs, GOP_MS)
      return { data: await this.read(profile, gopStartMs, GOP_MS), gopStartMs, gopDurMs: GOP_MS }
    },
  }

  private async read(profile: string, startMs: number, durMs: number): Promise<Uint8Array> {
    this.atWork += 1
    this.mostAtWork = Math.max(this.mostAtWork, this.atWork)
    try {
      if (this.readMs > 0) await new Promise((done) => setTimeout(done, this.readMs))
      if (this.fails) throw new Error('the disk does not answer')
      this.reads.push({ profile, startMs, durMs })
      return new TextEncoder().encode(JSON.stringify({ profile, startMs, durMs }))
    } finally {
      this.atWork -= 1
    }
  }

  private locate(profile: string, epochMs: number): LocateResult {
    const own = this.footage.filter((footage) => footage.profile === profile)
    if (own.some(({ from, to }) => epochMs >= from && epochMs < to)) {
      return {
        kind: 'segment',
        startMs: startOf(epochMs, SEGMENT_MS),
        durMs: SEGMENT_MS,
        bytes: 100_000,
      }
    }
    const next = own.map(({ from }) => from).filter((from) => from > epochMs)
    const before = own.map(({ to }) => to).filter((to) => to <= epochMs)
    return {
      kind: 'gap',
      nearestEdgeMs: next.length === 0 ? null : Math.min(...next),
      ...(before.length === 0 ? {} : { prevEndMs: Math.max(...before) }),
    }
  }

  /** What a demuxer finds in the bytes of a read. */
  demux(bytes: Uint8Array): AccessUnit[] {
    const { profile, startMs, durMs } = JSON.parse(new TextDecoder().decode(bytes))
    const of = this.footage.find(
      (f) => f.profile === profile && startMs + durMs > f.from && startMs < f.to,
    )
    const { codec = 'h264', sets = PARAMETER_SETS, pictureBytes = 1_000 } = of ?? {}
    const picture = codec === 'h264' ? pictureOf : h265Picture
    return Array.from({ length: durMs / STEP_MS }, (_, index) => {
      const keyframe = (index * STEP_MS) % GOP_MS === 0
      return {
        data: picture(keyframe, keyframe ? pictureBytes * 10 : pictureBytes, sets),
        ptsMs: index * STEP_MS,
        keyframe,
        codec: codec === 'h264' ? ('H264' as const) : ('H265' as const),
      }
    })
  }
}

/** The recorder whose bytes the mocked demuxer reads. */
let demuxed: RecordingsModel | null = null
export const demuxFrom = (model: RecordingsModel): void => {
  demuxed = model
}
export const demuxOfModel = async (bytes: Uint8Array): Promise<AccessUnit[]> =>
  demuxed?.demux(bytes) ?? []
