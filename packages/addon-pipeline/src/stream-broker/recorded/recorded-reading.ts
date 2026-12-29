import type { IScopedLogger } from '@dominevo/types'
import { errMsg } from '@dominevo/types'
import { demuxSegmentPreferJsOffThread } from './demux-off-thread.js'
import { DemuxPathTally } from './demux-path-tally.js'
import type { LocateResult, ReadGopFn } from './recorded-feeder.js'
import type { ScrubFragmentCache } from './scrub-fragment-cache.js'
import { type AccessUnit, FfmpegFallbackRefusedError } from './segment-demux.js'
import { warmFragment } from './warm-fragment.js'

export interface RecordedPlace {
  readonly deviceId: number
  readonly profile: string
}

/** How recorded footage is reached: the recorder's own methods, given by the addon. */
export interface RecordedAccess {
  readonly locate: (args: RecordedPlace & { readonly epochMs: number }) => Promise<LocateResult>
  /** A whole segment. */
  readonly readBytes: (args: RecordedPlace & { readonly startMs: number }) => Promise<Uint8Array>
  /** The one group of pictures that covers a moment. Absent: whole segments are read. */
  readonly readGop?: (
    args: RecordedPlace & {
      readonly startMs: number
      readonly segmentDurMs: number
      readonly epochMs: number
    },
  ) => Promise<{ data: Uint8Array; gopStartMs: number; gopDurMs: number }>
}

export interface RecordedReadingInput {
  readonly deviceId: number
  readonly access: RecordedAccess
  /** Read at each demux, so that a changed setting lands. `null`: there is no fallback. */
  readonly ffmpegPath: () => string | null
  /** The fallback was needed and there is no binary for it. */
  readonly onNoFfmpeg: () => void
  /** Every line of this carries `deviceId` as its tag. */
  readonly logger: Pick<IScopedLogger, 'info' | 'warn'>
  /** On every line: who is watching. */
  readonly meta: Readonly<Record<string, unknown>>
}

/** What a feeder and the warm-up need of the recorder, for one viewer. */
export interface RecordedReading {
  readonly demux: (bytes: Uint8Array) => Promise<AccessUnit[]>
  readonly demuxTally: DemuxPathTally
  readonly readGop: ReadGopFn | undefined
  /** `undefined` without {@link readGop}. */
  readonly warm:
    | ((cache: ScrubFragmentCache, profile: string, epochMs: number) => Promise<void>)
    | undefined
}

/**
 * The reading half of recorded playback, the same for every host of the timeline: a fragment demuxed
 * by the warm-up is byte-identical to one demuxed during a drag, whoever is shown it.
 */
export function createRecordedReading(input: RecordedReadingInput): RecordedReading {
  const { deviceId, access, ffmpegPath, onNoFfmpeg, logger, meta } = input
  const tags = { deviceId }
  // WHICH demux served each fragment, for the whole session: the off-thread parse or the ffmpeg
  // subprocess. The feeder diffs this per drag; the throttled line below carries the reason.
  const demuxTally = new DemuxPathTally()

  const demux: RecordedReading['demux'] = (bytes) =>
    demuxSegmentPreferJsOffThread(bytes, {
      ffmpegPath: ffmpegPath(),
      deviceId,
      onDemuxPath: (outcome) => {
        const report = demuxTally.record(outcome, Date.now())
        if (!report) return
        // Throttled, not once per session: a fallback RATE that changes meanwhile is exactly what
        // a single line hides, and `suppressed` says how many this one stands for.
        const { reason, ffmpegTotal, suppressed } = report
        logger.warn('recorded playback: JS full demux failed — ffmpeg subprocess fallback', {
          tags,
          meta: { ...meta, deviceId, reason, ffmpegTotal, suppressed },
        })
      },
    }).catch((err: unknown) => {
      if (err instanceof FfmpegFallbackRefusedError) onNoFfmpeg()
      throw err
    })

  const readOne = access.readGop
  const readGop: ReadGopFn | undefined =
    readOne === undefined
      ? undefined
      : async ({ profile, segmentStartMs, segmentDurMs, epochMs }) => {
          const read = await readOne({
            deviceId,
            profile,
            startMs: segmentStartMs,
            segmentDurMs,
            epochMs,
          })
          return { gopStartMs: read.gopStartMs, gopDurMs: read.gopDurMs, bytes: read.data }
        }

  const warm: RecordedReading['warm'] =
    readGop === undefined
      ? undefined
      : async (cache, profile, epochMs) => {
          const onLog = (msg: string, data: Record<string, unknown>): void =>
            logger.info(msg, { tags, meta: { ...meta, deviceId, ...data } })
          try {
            await warmFragment(
              { deviceId, locate: access.locate, readGop, demux, cache, onLog },
              profile,
              epochMs,
            )
          } catch (err) {
            // It costs nothing but the head start, but a silent failure reads like one that worked.
            logger.warn('recorded: warm failed', {
              tags,
              meta: { ...meta, deviceId, profile, epochMs, error: errMsg(err) },
            })
          }
        }

  return { demux, demuxTally, readGop, warm }
}
