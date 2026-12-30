import type { HubMessage, MediaAccept, MediaRefusalWord, PageMessage } from '@dominevo/types'
import type { SoundListener, SoundListening } from '../camera-sound/sound-frame.js'
import type {
  GopAttachHandle,
  GopAttachHandlers,
} from '../stream-broker/gop-attach/gop-attachment.js'
import type { Tier } from '../webrtc/adaptive-controller.js'

export type OpenRequest = Extract<PageMessage, { t: 'open' }>
type Opened = Extract<HubMessage, { t: 'opened' }>
type Refused = Extract<HubMessage, { t: 'refused' }>

/** An `open` of a live picture. */
export interface LiveOpenRequest extends OpenRequest {
  readonly start: Extract<OpenRequest['start'], { kind: 'live' }>
}

/** What the page is told about the camera and the picture it gets. */
export type OpenedFacts = Omit<Opened, 't' | 'stream'>

export interface OpenRefusal extends Pick<Refused, 'codec' | 'wakeable' | 'retryAfterS'> {
  readonly reason: MediaRefusalWord
  /** Take the view to the other transport. */
  readonly fallback: boolean
}

/** What is on the wire: the part of `opened` that may change later. */
export type ServedPicture = Pick<OpenedFacts, 'served' | 'codecPath' | 'reduced'>

/** Pictures that are ready to be attached. Exactly one of the two is called. */
export interface LivePictures {
  /** `StreamBroker.attachFromCurrentGop`, with who is asking. */
  attach(handlers: GopAttachHandlers): GopAttachHandle
  /** Nobody will attach: what was prepared for it can go. */
  release(): void
}

/** The sound of the camera, for a stream that may ask for it now or later. */
export interface LiveSound {
  /** Nothing is started for it before this. At most one at a time. */
  listen(listener: SoundListener): SoundListening
  /** The stream is over. Whoever attaches calls it; {@link LivePictures.release} does it too. */
  release(): void
}

export interface FullPicture {
  readonly served: ServedPicture
  readonly pictures: LivePictures
}

/** The picture served is not the one asked for, which may still come. */
export interface FullPictureLater {
  /** What is true of the picture served when the full one does not come. */
  readonly otherwise: ServedPicture
  /**
   * Called once after the attach, also when that failed: then `signal` is aborted, and what was
   * started for it is let go. `null`: it does not come.
   */
  full(signal: AbortSignal): Promise<FullPicture | null>
}

/** A step of "Automatic": a quality of the camera, or the bottom one of 360 lines. */
export type QualityStep = Tier | 'smallest'

export type StepRefusal =
  /** It would start a conversion while detection is slow (D1309). */
  | { readonly why: 'detection-busy' }
  /** The device cannot play it, and it is not converted. */
  | { readonly why: 'not-taken' }
  /** The device was never asked about this codec. */
  | { readonly why: 'codec-unasked'; readonly codec: string }
  | { readonly why: 'unavailable' }

export type StepOpening =
  | { readonly ok: true; readonly served: ServedPicture; readonly pictures: LivePictures }
  | { readonly ok: false; readonly refusal: StepRefusal }

/** What a stream opened with `auto` may show (D1316). */
export interface QualitySteps {
  /**
   * The qualities it may show, the best first. The last one is where it starts. Both follow the camera:
   * its streams are read again each time a step is opened.
   */
  readonly tiers: readonly Tier[]
  readonly start: Tier
  /** What a step takes, in kbit/s; `null` when nobody measured it. */
  kbps(step: QualityStep): number | null
  /** Never wakes a camera, and never starts a conversion that the brake holds back. */
  open(step: QualityStep, signal: AbortSignal): Promise<StepOpening>
  /** `true` once a step refused with `detection-busy` may be had again, `false` when `signal` ended it. */
  untilNotBusy(signal: AbortSignal): Promise<boolean>
  /** The device answered about more codecs. */
  answered(accept: MediaAccept): void
}

export type LiveOpening =
  | ({
      readonly ok: true
      readonly opened: OpenedFacts
      readonly later?: FullPictureLater
      /** Absent: no command about sound is served. */
      readonly sound?: LiveSound
      /** Only for `auto`: the session goes up and down between them. */
      readonly auto?: QualitySteps
    } & LivePictures)
  | { readonly ok: false; readonly refusal: OpenRefusal }

/** A stream without pictures: its sound, which also lets go of what was started for it. */
export type SoundOnlyOpening =
  | {
      readonly ok: true
      readonly opened: OpenedFacts
      readonly sound: LiveSound
      /** The stream is not shown after all. */
      release(): void
    }
  | { readonly ok: false; readonly refusal: OpenRefusal }

/** Why the first picture takes longer than usual. */
export type OpeningWait = 'waking' | 'converting'

/**
 * Who finds the picture of an `open` that was admitted ({@link StreamGate}): the quality, the camera
 * that sleeps, what the device can play. The session asks once per `open` and knows none of it.
 */
export interface LiveOpener {
  /**
   * Exactly one of `attach` and `release` is called on what it answers; `release` lets go of what
   * comes `later` too. `onWait` tells the page why it takes long. `signal` aborts when nobody waits
   * any more: the page closed the stream, the connection ended, or the time for it is over. The
   * opener then stops where it is.
   */
  open(
    request: LiveOpenRequest,
    onWait: (wait: OpeningWait) => void,
    signal: AbortSignal,
  ): Promise<LiveOpening>
  /**
   * The same for a stream that asks for no picture (`pictures: false`): nothing is attached and
   * nothing is converted. Absent: no stream without pictures is served.
   */
  openSoundOnly?(
    request: LiveOpenRequest,
    onWait: (wait: OpeningWait) => void,
    signal: AbortSignal,
  ): Promise<SoundOnlyOpening>
}
