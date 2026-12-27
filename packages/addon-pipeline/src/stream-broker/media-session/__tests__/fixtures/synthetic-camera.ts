import type {
  GopAttachHandle,
  GopAttachHandlers,
  GopAttachPhase,
  GopAttachReport,
  GopAttachStart,
} from '../../../stream-broker/gop-attach/gop-attachment.js'
import { cameraPictures, UNSTATED } from '../../../__tests__/fixtures/gop-stream.js'
import { nalsOfPicture } from '../../video-units.js'
import type { FakeClock } from './fake-clock.js'

const START_CODE = Buffer.from([0, 0, 0, 1])
const annexB = (nals: readonly Buffer[]): Buffer =>
  Buffer.concat(nals.flatMap((nal) => [START_CODE, nal]))

/** The parameter sets of a real encoder, which do not say "no reordering". */
export const PARAMETER_SETS = nalsOfPicture(cameraPictures(UNSTATED)[0]!.annexB).filter((nal) =>
  [7, 8].includes((nal[0] ?? 0) & 0x1f),
)

/** Another picture parameter set: the camera changed it. */
export const OTHER_PPS = Buffer.from([0x68, 0xc8, 0x42, 0x3c, 0x80])

/** A picture of `bytes` bytes: the sizes are the camera's, the pixels are nobody's. */
export function pictureOf(
  keyframe: boolean,
  bytes: number,
  sets: readonly Buffer[] = PARAMETER_SETS,
): Buffer {
  const slice = Buffer.alloc(Math.max(bytes, 8), 0xa5)
  slice[0] = keyframe ? 0x65 : 0x41
  return annexB(keyframe ? [...sets, slice] : [slice])
}

export interface CameraShape {
  readonly keyframeBytes: number
  readonly pictureBytes: number
  readonly gop: number
  readonly stepMs?: number
  /** The parameter sets of each GOP, by its number. */
  readonly setsOf?: (gop: number) => readonly Buffer[] | undefined
}

/** 4K at 16 Mbit/s, 25 pictures/s, a keyframe every 2 s ten times the size of a picture. */
export const SIXTEEN_MBIT: CameraShape = (() => {
  const perGop = (16_000_000 / 8) * 2
  const pictureBytes = Math.round(perGop / 59)
  return { gop: 50, pictureBytes, keyframeBytes: pictureBytes * 10 }
})()

/** 640x360, about 300 kbit/s. */
export const LOW: CameraShape = { gop: 50, pictureBytes: 1_000, keyframeBytes: 20_000 }

const START: GopAttachStart = {
  run: 1,
  source: 'current-gop',
  codec: 'h264',
  reordering: 'none',
  reorderingBasis: 'pictures',
  parameterSets: 'in-band',
}

/**
 * A camera and its broker, as `attachFromCurrentGop` behaves: at the attach the current GOP in one
 * go, then one picture per step of the clock. A spec can also restart it, end it or send by hand.
 */
export class SyntheticCamera {
  private handlers: GopAttachHandlers | null = null
  private phase: GopAttachPhase = 'waiting-keyframe'
  private run = 1
  private runBeganAt = 0
  private count = 0
  readonly handle: GopAttachHandle

  constructor(
    private readonly clock: FakeClock,
    private readonly shape: CameraShape,
    /** How far into its GOP the camera is at the attach. */
    private readonly held = 0,
  ) {
    const phase = (): GopAttachPhase => this.phase
    this.handle = {
      get phase() {
        return phase()
      },
      close: () => {
        this.phase = 'closed'
      },
    }
  }

  get closed(): boolean {
    return this.phase === 'closed'
  }

  private get stepMs(): number {
    return this.shape.stepMs ?? 40
  }

  /** Attaches, and goes on by itself when `runs`. */
  attach(handlers: GopAttachHandlers, runs = true): GopAttachHandle {
    this.handlers = handlers
    if (this.held > 0) this.begin(this.held, {})
    if (runs) this.tick()
    return this.handle
  }

  begin(held: number, start: Partial<GopAttachStart>): void {
    const handlers = this.handlers
    if (handlers === null) return
    const begins = { ...START, ...start, run: this.run }
    this.phase = 'live'
    this.runBeganAt = this.count
    handlers.onStart(begins, this.handle)
    const burst = Array.from({ length: held }, () => this.next())
    for (const unit of burst) {
      if (this.phase === 'live') handlers.onUnit({ ...unit, burst: true }, this.handle)
    }
    if (this.phase !== 'live') return
    const report: GopAttachReport = {
      ...begins,
      requestedMs: 0,
      burstUnits: held,
      burstBytes: burst.reduce((sum, unit) => sum + unit.data.byteLength, 0),
      burstMs: (held - 1) * this.stepMs,
      waitedMs: 0,
      drainMs: 0,
      skippedUnits: 0,
    }
    handlers.onAttached?.(report)
  }

  /** The source is dialed again: the next picture is a keyframe on another clock. */
  restart(held = 1): void {
    this.run += 1
    this.count = 0
    this.begin(held, { source: 'next-keyframe' })
  }

  reorder(): void {
    this.handlers?.onReordering?.(this.handle)
  }

  brokerStops(): void {
    this.phase = 'closed'
    this.handlers?.onClosed?.('the broker stopped')
  }

  send(count = 1): void {
    for (let index = 0; index < count; index += 1) {
      if (this.phase !== 'live') return
      this.handlers?.onUnit({ ...this.next(), burst: false }, this.handle)
    }
  }

  private tick(): void {
    this.clock.after(this.stepMs, () => {
      if (this.phase === 'closed') return
      if (this.phase === 'live') this.send()
      else this.begin(1, { source: 'next-keyframe' })
      this.tick()
    })
  }

  private next(): { readonly data: Buffer; readonly keyframe: boolean; readonly mediaMs: number } {
    const keyframe = this.count % this.shape.gop === 0
    const gop = Math.floor(this.count / this.shape.gop)
    const mediaMs = (this.count - this.runBeganAt) * this.stepMs
    this.count += 1
    const bytes = keyframe ? this.shape.keyframeBytes : this.shape.pictureBytes
    const sets = this.shape.setsOf?.(gop)
    return { data: pictureOf(keyframe, bytes, sets), keyframe, mediaMs }
  }
}
