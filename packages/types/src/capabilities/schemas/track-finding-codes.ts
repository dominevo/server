/**
 * The finding codes of the track media-contract audit (`UNVERIFIED` names the
 * checks a failed read kept from running). A closed set: a client that groups
 * or sorts by code (the CLI, the operator MCP, an admin view) must not meet a
 * code it has never heard of. A file of its own so the track report can name
 * the set without importing the capability.
 */
export const TRACK_FINDING_CODES = [
  'ZERO_MEDIA',
  'MISSING_FIRSTFRAME',
  'MISSING_LASTFRAME',
  'MISSING_THUMBNAIL',
  'FF_EQ_LF',
  'LASTFRAME_STALE',
  'MEDIA_STOPPED_EARLY',
  'BEST_SHOT_STALE',
  'BEST_AT_EDGE',
  'ENDED_MID_FRAME',
  'FRAGMENT_SUSPECT',
  'FACE_EXPECTED_MISSING',
  'PLATE_EXPECTED_MISSING',
  'MEDIA_UNREADABLE',
  'UNVERIFIED',
  'DEVICE_AUDIT_ERROR',
] as const
