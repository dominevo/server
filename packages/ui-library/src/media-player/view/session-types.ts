/** What a live view is given, and what it says. */
import type { MediaQuality, MediaViewSize } from '@dominevo/types/media-protocol'
import type { HubLink } from '../connection'
import type { DecoderAnswers, MediaSourceChoice, SoundContext } from '../sink'
import type { TalkNews, TalkOptions } from '../talk'
import type { ClimbReport } from './climb'
import type { ClipNews } from './clip-news'
import type { HandOverReason } from './reasons'
import type { NextFrame } from './finger-pace'
import type { SoundNews } from './sound-news'
import type { TimelineNews, ViewStart } from './timeline-news'
import type { Trouble, TryingAgain } from './trouble-log'
import type { AttachCost, OpenedPicture, WaitingFor } from './view-stream'

export type LiveViewState =
  | { readonly state: 'connecting'; readonly waitingFor: WaitingFor | null }
  | { readonly state: 'playing' }
  /** No picture, and the view goes on trying by itself. Said again after each attempt. */
  | TryingAgain
  /** Nothing is tried any more until a person asks. Only `not-found` is asked again, seldom. */
  | {
      readonly state: 'error'
      readonly reason: string
      /** Another attempt would end the same: no right, no decoder. */
      readonly isFinal: boolean
    }

/** The moments of one opening, in ms from the start of the view, and what they were of. */
export interface OpeningReport {
  readonly connectedMs: number | null
  readonly warmConnection: boolean | null
  readonly carrier: string | null
  readonly openedMs: number | null
  readonly firstPictureMs: number | null
  /** Drawn on the screen. `null`: it never was. */
  readonly drawnMs: number | null
  readonly codec: string | null
  readonly codecPath: string | null
  readonly reduced: string | null
  readonly served: string | null
  readonly attach: AttachCost['source'] | null
  /** The camera had to be woken, or converted, first. */
  readonly waitedFor: WaitingFor | null
  readonly mediaSource: MediaSourceChoice['api'] | null
}

export interface LiveSessionEvents {
  state(state: LiveViewState): void
  /** What the hub sends now. */
  served(picture: OpenedPicture): void
  /** Once, at the first picture on the screen. */
  drawn(report: OpeningReport): void
  climbed(report: ClimbReport): void
  /** Each time the sound of the view changes: whether it is heard, and why not. */
  sound(news: SoundNews): void
  /** Live or a recording, where in it, and what became of a command of `LiveSession.timeline`. */
  timeline(news: TimelineNews): void
  /** What a clip shows, what became of a command of `LiveSession.clip`, and why it is over. */
  clip(news: ClipNews): void
  /** Whether a press would talk, and what became of the last one. Only with `talk` in the input. */
  talk(news: TalkNews): void
  /** One failure, and when the next attempt is made. */
  trouble(trouble: Trouble): void
  /** The video element is about to lose its picture: the owner draws it until the next one. */
  blanked(): void
  /** The person may not see this camera. The video element is empty: the owner removes what it drew. */
  denied(): void
  /** Once, and the last thing it says. The last picture stays until `close`. */
  handOver(reason: HandOverReason, detail: string | null, report: OpeningReport): void
}

export interface LiveSessionInput {
  readonly link: HubLink
  readonly video: HTMLVideoElement
  readonly camera: number
  readonly quality: MediaQuality
  /**
   * Default: live. In a recording the live camera is not opened, nor woken. A clip is opened only for a
   * person (`isAsked`), and may wake the camera that keeps it.
   */
  readonly start?: ViewStart
  /** Default: `true`. Later it is `setMuted`. */
  readonly isMuted?: boolean
  /** What the sound comes out of. Default: an element of its own, in no page. */
  readonly makeAudioElement?: () => HTMLAudioElement
  /** What a track of the sound is made with. Default: the browser's own, once a track is asked for. */
  readonly makeSoundContext?: () => SoundContext | null
  /** Given: the view can be talked through, with `LiveSession.talk`. */
  readonly talk?: TalkOptions
  /** `false`: the view opens by itself, and wakes no camera. */
  readonly isAsked?: boolean
  /** `null`: this browser has no media source. */
  readonly mediaSource?: MediaSourceChoice | null
  /** Shared by the views of a page: the device answers the same for each. */
  readonly answers?: DecoderAnswers
  /** The link to the hub, for the climb of "Automatic" on a hub that does not decide it. */
  readonly measureLink: () => Promise<number | undefined>
  /** The longer side in device pixels, for the same. */
  readonly surfacePx: () => number | null
  /** In CSS px, for a hub that decides. `null`: not laid out. */
  readonly viewSize: () => MediaViewSize | null
  readonly events: LiveSessionEvents
  readonly now?: () => number
  /** Default: the browser's own. */
  readonly nextFrame?: NextFrame
  /** Of the pauses between attempts, 0 to 1. */
  readonly random?: () => number
}

/** Why a second stream is opened beside the one that is shown. */
export type ChangeCause = 'climb' | 'step-back' | 'quality' | 'new-address'

export const NOTHING_YET: OpeningReport = {
  connectedMs: null,
  warmConnection: null,
  carrier: null,
  openedMs: null,
  firstPictureMs: null,
  drawnMs: null,
  codec: null,
  codecPath: null,
  reduced: null,
  served: null,
  attach: null,
  waitedFor: null,
  mediaSource: null,
}
