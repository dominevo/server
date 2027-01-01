/**
 * The live and playback protocol between a player page and the hub (planning#1368): binary messages
 * for pictures and sound, JSON text for everything else, the same on both carriers.
 *
 * Pure code for a browser and for Node: no API that only one of them has. A page imports
 * `@dominevo/types/media-protocol`; hub code imports the same names from `@dominevo/types`.
 */

export {
  MEDIA_CLOSE_CODES,
  type MediaByeReason,
  MediaByeReasonSchema,
  mediaByeReasonOf,
} from './close.js'
export {
  decodeMediaMessage,
  encodeMediaFiller,
  encodeMediaMessage,
  type MediaFlags,
  type MediaHeader,
  type MediaHeaderInput,
  type MediaMessage,
  wrapMediaRun,
} from './header.js'
export {
  decodeHubMessage,
  type HubMessage,
  HubMessageSchema,
  MEDIA_FEATURES,
  type MediaAutoState,
  type MediaFeature,
  type MediaLimits,
  MediaLimitsSchema,
  type MediaRefusalWord,
  MediaRefusalWordSchema,
} from './hub-messages.js'
export {
  HUB_TO_PAGE_KINDS,
  MEDIA_CHANNEL_OFFER_MAX_CHARS,
  MEDIA_CHANNEL_OPEN_MAX_MS,
  MEDIA_FILLER_CODE,
  MEDIA_HEADER_BYTES,
  MEDIA_KIND_CODES,
  MEDIA_KIND_MAX_BYTES,
  MEDIA_MAX_NALS,
  MEDIA_MAX_PIECES,
  MEDIA_MAX_WAITING_BYTES,
  MEDIA_MAX_WAITING_MESSAGES,
  MEDIA_PIECE_MAX_BYTES,
  MEDIA_SOCKET_ROUTE,
  MEDIA_SUBPROTOCOL,
  MEDIA_TEXT_MAX_CHARS,
  MEDIA_UNIT_MAX_BYTES,
  MEDIA_WAITING_PIECE_COST,
  type MediaKind,
  PAGE_TO_HUB_KINDS,
} from './limits.js'
export { SOUND_CONNECTION_QUERY } from './sound-connection.js'
export {
  LIVE_PROTOCOL_DEFAULT_QUERY,
  LIVE_PROTOCOL_DEFAULT_WORDS,
  type LiveProtocolDefault,
  type LiveProtocolDefaultAnswer,
  LiveProtocolDefaultAnswerSchema,
  LiveProtocolDefaultSchema,
} from './live-protocol-default.js'
export {
  MEDIA_MAX_RATE,
  MEDIA_MIN_RATE,
  type MediaQuality,
  MediaQualitySchema,
} from './message-fields.js'
export {
  encodeMediaText,
  type MediaTextRefusalReason,
  type MediaTextRefused,
  type MediaTextResult,
  type MediaTextTaken,
} from './message-text.js'
export {
  type ReorderingAction,
  type RewrittenSet,
  type RewrittenSets,
  withoutReordering,
  withoutReorderingInSets,
} from './no-reordering.js'
export {
  decodePageMessage,
  type MediaAccept,
  MediaAcceptSchema,
  type MediaStart,
  MediaStartSchema,
  type MediaViewSize,
  MediaViewSizeSchema,
  type PageMessage,
  PageMessageSchema,
} from './page-messages.js'
export {
  type AudioConfig,
  decodeAudioConfig,
  decodeVideoConfig,
  encodeAudioConfig,
  encodeVideoConfig,
  joinNalUnits,
  type MediaVideoCodec,
  splitNalUnits,
  type VideoConfig,
} from './payloads.js'
export {
  type LiveHubSide,
  LiveHubSideSchema,
  type LiveLateness,
  type LiveReceivingSide,
  LiveReceivingSideSchema,
  type LiveServedStep,
  type LiveSoundCarried,
  LiveSoundCarriedSchema,
  type LiveSoundConnection,
  LiveSoundConnectionSchema,
  type LiveSoundMove,
  LiveSoundMoveSchema,
  type LiveSoundPlace,
  LiveSoundPlaceSchema,
  type LiveSoundTravel,
  LiveSoundTravelSchema,
  type LiveTestLine,
  LiveTestLineSchema,
  type LiveTestReport,
  LiveTestReportSchema,
  type LiveTestScenario,
  LiveTestScenarioSchema,
  type LiveTimelineEvent,
  LiveTimelineEventSchema,
} from './live-test-report.js'
export { ReceivingMeter } from './receiving-meter.js'
export {
  encodeMediaPieces,
  MediaReassembler,
  type ReassemblyOptions,
  type ReassemblyOutcome,
} from './pieces.js'
export type { MediaRefusalReason, MediaRefused, MediaResult, MediaTaken } from './result.js'
export {
  LIVE_SESSION_STREAMS_MAX,
  LIVE_SESSIONS_ENDED_MAX,
  LIVE_TEST_DEFAULT_S,
  LIVE_TEST_LINES,
  LIVE_TEST_MAX_S,
  type LiveSessionConnection,
  LiveSessionConnectionSchema,
  type LiveSessionStream,
  LiveSessionStreamSchema,
  type LiveSessionsAnswer,
  LiveSessionsAnswerSchema,
  type LiveTestLineName,
  LiveTestLineNameSchema,
  type LiveTestRequest,
  LiveTestRequestSchema,
  type LiveTestResult,
  LiveTestResultSchema,
} from './live-sessions.js'
