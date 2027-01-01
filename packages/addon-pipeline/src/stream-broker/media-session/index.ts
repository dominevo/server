/**
 * The session of the live and playback protocol, without a network (planning#1368). A plane or a
 * channel builds one {@link MediaSession} per connection and feeds it what its {@link MediaCarrier}
 * receives.
 */

export type { MediaCarrier, MediaCarrierEvents, MediaCarrierKind } from './carrier.js'
export type {
  ClipEvents,
  ClipInfo,
  ClipPlayer,
  ClipPlayInput,
  ClipStart,
  ClipViewer,
} from './clip-source.js'
export { heard } from './device-answers.js'
export { type LeftOut, LeftOutCount } from './left-out.js'
export { PIECE_BYTES } from './limits.js'
export type {
  FullPictureLater,
  LiveOpener,
  LiveOpening,
  LiveOpenRequest,
  LivePictures,
  LiveSound,
  OpenedFacts,
  OpeningWait,
  OpenRefusal,
  OpenRequest,
  QualityStep,
  QualitySteps,
  ServedPicture,
  SoundOnlyOpening,
  StepOpening,
  StepRefusal,
} from './live-source.js'
export {
  MediaSession,
  type MediaSessionDeps,
  type OpenStreamFacts,
  type SessionSnapshot,
} from './media-session.js'
export { numbered } from './media-stream.js'
export { NotRewrittenLog } from './not-rewritten-log.js'
export type {
  RecordedAsk,
  RecordedCommand,
  RecordedEvents,
  RecordedLink,
  RecordedPlayer,
  RecordedPlayInput,
  RecordedSoundFrame,
  RecordedUnit,
  RecordedViewer,
  ServedRecording,
} from './recorded-source.js'
export { reachKindOfStart, type StreamEntry, type StreamGate } from './stream-gate.js'
export type { StreamSaid } from './stream-said.js'
export type { TalkDesk, TalkEndWord, TalkVoice } from './stream-talks.js'
export { busValueSources, type StreamValueSources } from './stream-values.js'
