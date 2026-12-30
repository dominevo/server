/** What a clip needs of the view it is shown in. */
import type { MediaFeature, MediaQuality } from '@dominevo/types/media-protocol'
import type { HubLink } from '../connection'
import type { DecoderAnswers, LiveSink } from '../sink'
import type { NextFrame } from './finger-pace'
import type { OpeningLog } from './opening-log'
import type { SystemLimit } from './reasons'
import type { LiveSessionEvents } from './session-types'
import type { ViewSound } from './view-sound'
import type { ViewStream } from './view-stream'

export interface ClipHost {
  readonly link: Pick<HubLink, 'acquire' | 'giveUp'>
  /** Of the view. */
  readonly camera: number
  readonly answers: DecoderAnswers
  readonly sound: ViewSound
  readonly now: () => number
  readonly nextFrame: NextFrame
  /** Made when there is none. `null`: this browser cannot. */
  readonly makeSink: () => LiveSink | null
  readonly sink: () => LiveSink | null
  /** What the person chose. A clip is asked for it once. */
  readonly quality: () => MediaQuality
  readonly isHidden: () => boolean
  readonly isServed: (feature: MediaFeature) => boolean | null
  readonly log: Pick<OpeningLog, 'connected' | 'attached' | 'waited'>
  /** Its first picture is on the screen. */
  readonly shown: (stream: ViewStream) => void
  /** The view cannot be shown here at all. */
  readonly leaves: (limit: SystemLimit) => void
  /** The person may not see it: what is on the screen goes. */
  readonly removesPicture: () => void
  readonly events: Pick<LiveSessionEvents, 'state' | 'served' | 'clip'>
}
