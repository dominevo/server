/**
 * The live and playback protocol between a player page and the hub (planning#1368): binary messages
 * for pictures and sound, JSON text for everything else, the same on both carriers.
 *
 * Pure code for a browser and for Node: no API that only one of them has. A page imports
 * `@dominevo/types/media-protocol`; hub code imports the same names from `@dominevo/types`.
 */
export {
  HUB_TO_PAGE_KINDS,
  MEDIA_FILLER_CODE,
  MEDIA_CHANNEL_OFFER_MAX_CHARS,
  MEDIA_CHANNEL_OPEN_MAX_MS,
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
export type { MediaRefusalReason, MediaRefused, MediaResult, MediaTaken } from './result.js'
export {
  type MediaFlags,
  type MediaHeader,
  type MediaHeaderInput,
  type MediaMessage,
  decodeMediaMessage,
  encodeMediaFiller,
  encodeMediaMessage,
  wrapMediaRun,
} from './header.js'
export {
  MediaReassembler,
  type ReassemblyOptions,
  type ReassemblyOutcome,
  encodeMediaPieces,
} from './pieces.js'
export {
  type AudioConfig,
  type MediaVideoCodec,
  type VideoConfig,
  decodeAudioConfig,
  decodeVideoConfig,
  encodeAudioConfig,
  encodeVideoConfig,
  joinNalUnits,
  splitNalUnits,
} from './payloads.js'
export {
  type ReorderingAction,
  type RewrittenSet,
  type RewrittenSets,
  withoutReordering,
  withoutReorderingInSets,
} from './no-reordering.js'
export {
  MEDIA_MAX_RATE,
  MEDIA_MIN_RATE,
  type MediaQuality,
  MediaQualitySchema,
} from './message-fields.js'
export {
  MEDIA_CLOSE_CODES,
  type MediaByeReason,
  MediaByeReasonSchema,
  mediaByeReasonOf,
} from './close.js'
export {
  type MediaTextRefusalReason,
  type MediaTextRefused,
  type MediaTextResult,
  type MediaTextTaken,
  encodeMediaText,
} from './message-text.js'
export {
  type MediaAccept,
  MediaAcceptSchema,
  type MediaStart,
  MediaStartSchema,
  type MediaViewSize,
  MediaViewSizeSchema,
  type PageMessage,
  PageMessageSchema,
  decodePageMessage,
} from './page-messages.js'
export {
  type HubMessage,
  HubMessageSchema,
  MEDIA_FEATURES,
  type MediaAutoState,
  type MediaFeature,
  type MediaLimits,
  MediaLimitsSchema,
  type MediaRefusalWord,
  MediaRefusalWordSchema,
  decodeHubMessage,
} from './hub-messages.js'
