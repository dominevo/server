/**
 * The session of the live and playback protocol, without a network (planning#1368). A plane or a
 * channel builds one {@link MediaSession} per connection and feeds it what its {@link MediaCarrier}
 * receives.
 */
export type { MediaCarrier, MediaCarrierKind } from './carrier.js'
export type {
  LiveOpener,
  LiveOpening,
  LiveOpenRequest,
  OpenedFacts,
  OpenRefusal,
} from './live-source.js'
export { MediaSession, type MediaSessionDeps } from './media-session.js'
export { NotRewrittenLog } from './not-rewritten-log.js'
