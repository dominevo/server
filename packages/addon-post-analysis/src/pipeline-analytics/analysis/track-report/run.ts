/**
 * `getTrackReport`: one track with its media audit and links (the `ops_track` tool).
 *
 * Reads this addon's own track and media index and the media-contract audit
 * ({@link TrackMediaAuditor}, the one copy of the rules), and the hub's address palette for the
 * links. Every read is independent: one that fails is `null` with its reason in `unavailable`, and
 * is never reported as "no media" or "no findings" (D393). What a closed track is expected to hold
 * and the reason a missing kind is attributed to follow D400.
 */
import type {
  LinkAddresses,
  MediaFileInfo,
  OpsLinkBase,
  Track,
  TrackFinding,
  TrackMediaAudit,
  TrackReportInput,
  TrackReportMedia,
  TrackReportResult,
} from '@dominevo/types'
import { opsLinksFor, pickLinkBase, TRACK_REPORT_FINDING_LIMIT } from '@dominevo/types'
import { attempt } from '../read.js'

/** What a closed track is expected to hold (D400); the derived kinds follow their source. */
export const EXPECTED_MEDIA_KINDS = ['keyFrame', 'firstFrame', 'lastFrame', 'thumbnail'] as const

export interface TrackReportPorts {
  readonly readTrack: (i: TrackReportInput) => Promise<Track | null>
  readonly listMedia: (
    i: TrackReportInput,
  ) => Promise<readonly Pick<MediaFileInfo, 'kind' | 'timestamp'>[]>
  readonly auditTrack: (i: TrackReportInput) => Promise<TrackMediaAudit>
  readonly readAddresses: () => Promise<LinkAddresses>
}

function missingKinds(track: Track, has: (kind: string) => boolean): TrackReportMedia['missing'] {
  if (track.active === true) return []
  const missing: { kind: string; reason: string }[] = []
  for (const kind of EXPECTED_MEDIA_KINDS) {
    if (has(kind)) continue
    let reason: string
    if (kind === 'keyFrame') {
      reason =
        track.previewMissReason ??
        'no reason recorded on the track (it predates the record, or the capture was never attempted)'
    } else if (!has('keyFrame') && (kind === 'lastFrame' || kind === 'thumbnail')) {
      reason = `follows the missing keyFrame: ${track.previewMissReason ?? 'cause not recorded'}`
    } else {
      reason = 'no reason recorded for this kind'
    }
    missing.push({ kind, reason })
  }
  return missing
}

function mediaReport(
  track: Track,
  media: readonly Pick<MediaFileInfo, 'kind' | 'timestamp'>[],
  findings: readonly TrackFinding[] | null,
): TrackReportMedia {
  const kinds: { [kind: string]: number } = {}
  for (const m of media) kinds[m.kind] = (kinds[m.kind] ?? 0) + 1
  const has = (kind: string): boolean => (kinds[kind] ?? 0) > 0
  const at = (kind: string): number | null => media.find((m) => m.kind === kind)?.timestamp ?? null
  return {
    kinds,
    bestShot: {
      eventId: track.bestEventId ?? null,
      thumbnailAt: at('thumbnail'),
      keyFrameAt: at('keyFrame'),
    },
    keyFrames: { keyFrame: has('keyFrame'), keyFrameSmall: has('keyFrameSmall') },
    missing: missingKinds(track, has),
    findings:
      findings === null
        ? null
        : findings
            .slice(0, TRACK_REPORT_FINDING_LIMIT)
            .map((f) => ({ code: f.code, detail: f.detail })),
    findingsTruncated:
      findings === null ? 0 : Math.max(0, findings.length - TRACK_REPORT_FINDING_LIMIT),
  }
}

export async function trackReport(
  ports: TrackReportPorts,
  input: TrackReportInput,
): Promise<TrackReportResult> {
  const unavailable: { [part: string]: string } = {}
  const [trackRead, mediaRead, auditRead, addressRead] = await Promise.all([
    attempt(() => ports.readTrack(input)),
    attempt(() => ports.listMedia(input)),
    attempt(() => ports.auditTrack(input)),
    attempt(() => ports.readAddresses()),
  ])
  const base = { deviceId: input.deviceId, trackId: input.trackId }
  const empty = { track: null, links: null, media: null, linksUnavailable: null }
  if (!trackRead.ok) {
    unavailable['track'] = trackRead.reason
    return { ...base, ...empty, found: null, unavailable }
  }
  const track = trackRead.value
  if (track === null) return { ...base, ...empty, found: false, unavailable }

  let link: OpsLinkBase | null = null
  if (addressRead.ok) link = pickLinkBase(addressRead.value)
  const linksUnavailable =
    link === null ? (addressRead.ok ? null : addressRead.reason) : (link.reason ?? null)

  if (!auditRead.ok) unavailable['findings'] = auditRead.reason
  if (!mediaRead.ok) unavailable['media'] = mediaRead.reason
  const findings = auditRead.ok ? auditRead.value.findings : null
  return {
    ...base,
    found: true,
    track: {
      className: track.className,
      state: track.state ?? null,
      active: track.active ?? null,
      firstSeen: track.firstSeen,
      lastSeen: track.lastSeen,
      durationMs: track.lastSeen - track.firstSeen,
      hasFace: track.hasFace ?? null,
      importance: track.importance ?? null,
    },
    links: link === null ? null : opsLinksFor(link, input.deviceId, track.firstSeen),
    media: mediaRead.ok ? mediaReport(track, mediaRead.value, findings) : null,
    linksUnavailable,
    unavailable,
  }
}
