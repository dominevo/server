/**
 * The player of the hub's media protocol (`@dominevo/types/media-protocol`): live pictures and
 * recordings without WebRTC. A page holds one `HubLink`; each view is a `MediaLivePlayer` on it.
 *
 * "Automatic" is the hub's where its `HubWord` names the feature `auto`: then `onServed` tells with
 * `auto` where it stands, and `reduced: 'link-slow'` that the link carries no more.
 *
 * Sound has an element of its own beside the picture's, which always stays muted. `isMuted` of the
 * player, or `setMuted` of its session, is the only switch; `onSound` tells what became of it.
 *
 * Who records the picture asks its session for the sound: `soundTrackOutlook` says beforehand whether there
 * is any, and `askForSoundTrack` gives a track that lives until it is given back, also of a muted view.
 *
 * A view starts live, or with `start` in a recording, and `LiveSession.timeline` takes it from one to
 * the other on the same stream. `onTimeline` tells what is shown. A hub that can has the feature
 * `recorded` in its `HubWord`, and a camera with recordings says so in `OpenedPicture.recorded`.
 *
 * A clip that a provider keeps, on the camera or on another home hub, has an axis of its own. A view starts
 * in one with `start`, or goes there with `LiveSession.clip.open`, always for a press: it may wake a camera,
 * so a clip that is over is never opened again by itself. `onClip` tells of it; `LiveSession.timeline` leads
 * back. The hub has the feature `clips`, and one of `analytics` is a recording.
 *
 * With `talk` a person talks through the camera: `LiveSession.talk.start()` in the press, `.stop()` on the
 * release. `onTalk` tells whether a press would do something, and what became of the last one. The page asks
 * the hub for the talk session, because only it knows the login.
 *
 * A page beside a picture that something else draws has a `SoundSession` on the same link: the sound of
 * the camera and the talk through it on a stream without pictures, where the hub has the feature
 * `sound-only`. Its `sounding` tells the moment sound really comes out of the page.
 */
export {
  type Acquired,
  dialWebSocket,
  HubLink,
  type HubLinkDeps,
  type HubWord,
  type LinkFailure,
  type LinkLimit,
  mediaSocketUrl,
  type Ticket,
  type TicketReason,
  type TicketRefusal,
} from './connection'
export { DecoderAnswers, findMediaSource, type MediaSourceChoice } from './sink'
export {
  type AskForTalkSession,
  type Microphone,
  type MicrophoneEvents,
  type MicrophoneTrouble,
  type OpenMicrophone,
  type TalkCommands,
  type TalkEnd,
  type TalkNews,
  type TalkObstacle,
  type TalkOptions,
  type TalkRefusal,
  type TalkReport,
  type TalkSessionAnswer,
  talkSessionAnswerOf,
  type TalkSessionAsk,
  type TalkState,
} from './talk'
export {
  type ClimbReport,
  type ClipAllows,
  type ClipAsked,
  type ClipCommands,
  type ClipEnd,
  type ClipIncomplete,
  type ClipInfo,
  type ClipNews,
  type ClipOver,
  type ClipState,
  type FailureReason,
  type HandOverReason,
  lastPictureOf,
  LiveSession,
  type LentSound,
  type LiveViewState,
  measureLink,
  MediaLivePlayer,
  type MediaLivePlayerProps,
  type MissingFunction,
  type OnClip,
  type OnSoundTrack,
  type OnTimeline,
  type OpenedPicture,
  type OpeningReport,
  type ScrubHint,
  type SoundNews,
  type SoundNotLent,
  type SoundReport,
  SOUND_ONLY_UNSERVED,
  SoundSession,
  type SoundSessionEvents,
  type SoundSessionInput,
  type SoundSessionState,
  type SoundState,
  type SoundTrackNews,
  type SoundTrackObstacle,
  type SoundTrackOutlook,
  type SoundTrackSilence,
  type SystemLimit,
  type TimelineCommands,
  type TimelineNews,
  type TimelineState,
  type Trouble,
  type TryingAgain,
  type ViewStart,
  WAKE_MAX_MS,
} from './view'
