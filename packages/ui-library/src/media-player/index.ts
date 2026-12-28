/**
 * The player of the hub's media protocol (`@dominevo/types/media-protocol`): a live picture without
 * WebRTC. A page holds one `HubLink`; each view is a `MediaLivePlayer` on it.
 */
export {
  type Acquired,
  dialWebSocket,
  HubLink,
  type HubLinkDeps,
  type LinkFailure,
  mediaSocketUrl,
  type Ticket,
  type TicketReason,
} from './connection'
export { DecoderAnswers, findMediaSource, type MediaSourceChoice } from './sink'
export {
  type ClimbReport,
  type FallbackReason,
  LiveSession,
  type LiveViewState,
  measureLink,
  MediaLivePlayer,
  type MediaLivePlayerProps,
  type OpenedPicture,
  type OpeningReport,
} from './view'
