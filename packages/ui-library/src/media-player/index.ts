/**
 * The player of the hub's media protocol (`@dominevo/types/media-protocol`): a live picture without
 * WebRTC. A page holds one `HubLink`; each view is a `MediaLivePlayer` on it.
 *
 * "Automatic" is the hub's where its `HubWord` names the feature `auto`: then `onServed` tells with
 * `auto` where it stands, and `reduced: 'link-slow'` that the link carries no more.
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
  type ClimbReport,
  type FailureReason,
  type HandOverReason,
  lastPictureOf,
  LiveSession,
  type LiveViewState,
  measureLink,
  MediaLivePlayer,
  type MediaLivePlayerProps,
  type MissingFunction,
  type OpenedPicture,
  type OpeningReport,
  type SystemLimit,
  type Trouble,
  type TryingAgain,
  WAKE_MAX_MS,
} from './view'
