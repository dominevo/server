/**
 * Real encoder output as a camera sends it: pictures cut into RTP packets, and the exact bytes
 * each picture must come out as. Shared by the specs of the attach from the current GOP.
 */
import type { IScopedLogger } from '@dominevo/types'
import { vi } from 'vitest'
import { RtpPacketizer } from '../../rtsp/rtp-packetizer.js'
import type {
  GopAttachHandlers,
  GopAttachReport,
  GopAttachStart,
  GopAttachUnit,
} from '../../stream-broker/gop-attach/gop-attachment.js'
import { type BitstreamCodec, nalType, picturesOf, readBitstream } from './slow-client.js'

const START_CODE = Buffer.from([0, 0, 0, 1])

export interface CameraPicture {
  readonly packets: readonly Buffer[]
  /** The access unit a consumer must receive, byte for byte. */
  readonly annexB: Buffer
  readonly keyframe: boolean
}

export interface CameraOptions {
  readonly codec?: BitstreamCodec
  readonly firstTimestamp?: number
  readonly ticksPerPicture?: number
  /** Bytes appended to every slice, so a small test picture weighs what a big one does. */
  readonly sliceFiller?: number
}

/** H.264 without B-frames whose parameter set does not SAY so, as many cameras send it. GOP 12. */
export const UNSTATED = 'no-reorder-statement.h264'
export const UNSTATED_GOP = 12
/** H.264 with B-frames, three slices per picture. */
export const REORDERED = 'closed-gop-multi-slice.h264'

export function cameraPictures(
  name: string,
  options: CameraOptions = {},
): readonly CameraPicture[] {
  const codec = options.codec ?? 'h264'
  const packetizer = new RtpPacketizer(codec, 96)
  const filler = Buffer.alloc(options.sliceFiller ?? 0, 0xa5)
  return picturesOf(codec, readBitstream(name)).map((source, index) => {
    const types = source.map((nal) => nalType(codec, nal))
    const nals = source.map((nal, i) =>
      codec === 'h264' && (types[i] ?? 0) <= 5 ? Buffer.concat([nal, filler]) : nal,
    )
    const timestamp =
      ((options.firstTimestamp ?? 90_000) + index * (options.ticksPerPicture ?? 3_600)) >>> 0
    return {
      packets: nals.flatMap((nal, i) =>
        packetizer.packetize(nal, timestamp, i === nals.length - 1).map((packet) => packet.data),
      ),
      annexB: Buffer.concat(nals.flatMap((nal) => [START_CODE, nal])),
      keyframe: types.some((type) => (codec === 'h264' ? type === 5 : type >= 16 && type <= 21)),
    }
  })
}

export function specLogger(): IScopedLogger {
  return {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    child: vi.fn().mockReturnThis(),
    withTags: vi.fn().mockReturnThis(),
  }
}

/** A consumer that writes down everything it was told, in one ordered list of calls. */
export class RecordingConsumer implements GopAttachHandlers {
  readonly calls: string[] = []
  readonly starts: GopAttachStart[] = []
  readonly units: GopAttachUnit[] = []
  readonly reports: GopAttachReport[] = []
  reorderings = 0

  onStart(start: GopAttachStart): void {
    this.calls.push('start')
    this.starts.push(start)
  }

  onUnit(unit: GopAttachUnit): void {
    this.calls.push('unit')
    this.units.push(unit)
  }

  onAttached(report: GopAttachReport): void {
    this.calls.push('attached')
    this.reports.push(report)
  }

  onReordering(): void {
    this.calls.push('reordering')
    this.reorderings += 1
  }
}

/** Which source picture each unit is, by its bytes: `-1` for bytes the camera never sent. */
export function indicesOf(
  units: readonly GopAttachUnit[],
  pictures: readonly CameraPicture[],
): readonly number[] {
  return units.map((unit) => pictures.findIndex((picture) => picture.annexB.equals(unit.data)))
}

export function range(from: number, to: number): readonly number[] {
  return Array.from({ length: to - from }, (_, i) => from + i)
}
