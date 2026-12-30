import type { CamProfile } from '@dominevo/types'
import type { RecordedAccess, RecordedReading } from '../recorded/recorded-reading.js'
import type { CachedFragment, ScrubFragmentCache } from '../recorded/scrub-fragment-cache.js'
import { asBuffer, codecOf, type RecordedCodecs } from './recorded-codecs.js'

/** Why a quality cannot be had at the position for now. */
export type NotNow = 'not-recorded' | 'unreadable' | 'slow-disk'

/** What is known of a quality at the position, once it was read. */
export type QualityThere =
  | {
      readonly is: 'there'
      /** What its footage weighs per second as it is played now. */
      readonly kbps: number
    }
  | { readonly is: 'not-now'; readonly why: NotNow }
  /** `askAbout`: the codec that the device was never asked about. */
  | { readonly is: 'unplayable'; readonly askAbout: string | null }

export interface QualityLookContext {
  readonly deviceId: number
  readonly locate: RecordedAccess['locate']
  readonly reading: Pick<RecordedReading, 'warm'>
  readonly cache: () => ScrubFragmentCache
  /** `false`: the disk is slow, and nothing is read that nobody waits for. */
  readonly isFast: () => boolean
  readonly codecs: RecordedCodecs
  /** Where the pointer is; `null` when there is no position, or nobody is there any more. */
  readonly positionMs: () => number | null
  readonly speed: () => number
}

const notNow = (why: NotNow): QualityThere => ({ is: 'not-now', why })

/** Reads one group of pictures of a quality at the position, and says whether it can be shown there. */
export class QualityLook {
  constructor(private readonly context: QualityLookContext) {}

  async at(quality: CamProfile): Promise<QualityThere> {
    const { deviceId, locate, reading, isFast, codecs, positionMs, speed } = this.context
    const atMs = positionMs()
    if (atMs === null || reading.warm === undefined) return notNow('unreadable')
    if (!isFast()) return notNow('slow-disk')
    const cache = this.context.cache()
    if (cache.covering(quality, atMs) === null) {
      const place = await locate({ deviceId, profile: quality, epochMs: atMs })
      if (place.kind !== 'segment') return notNow('not-recorded')
      if (positionMs() === null) return notNow('unreadable')
      await reading.warm(cache, quality, atMs)
    }
    const group = cache.covering(quality, atMs)
    const first = group?.aus[0]
    if (positionMs() === null || group === null || first === undefined) return notNow('unreadable')
    const refusal = codecs.judge(asBuffer(first.data), codecOf(first.codec))
    if (refusal === null) return { is: 'there', kbps: weightOf(group) * speed() }
    codecs.refuse(quality, atMs, refusal)
    return {
      is: 'unplayable',
      askAbout: refusal.reason === 'codec-unasked' ? refusal.codec : null,
    }
  }
}

/** Kbit/s of a group of pictures at normal speed. */
const weightOf = ({ aus, durMs }: CachedFragment): number =>
  durMs <= 0 ? 0 : (aus.reduce((sum, { data }) => sum + data.byteLength, 0) * 8) / durMs
