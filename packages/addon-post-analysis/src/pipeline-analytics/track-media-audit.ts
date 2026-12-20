/**
 * The track media-contract audit — the rules, and the reader that feeds them
 * from this addon's own stores.
 *
 * Aggregate percentages of missing media MISS the defects an operator sees;
 * this inspects a track (trajectory, media rows, timing, enrichment) and emits
 * per-track findings. Thresholds were tuned on the 2026-07-22 triage. The rules
 * ({@link analyzeTrack}) are pure; {@link TrackMediaAuditor} is the fetch loop
 * around them, so the CLI, the operator MCP and any view get ONE answer
 * (planning#1392: a tool is a thin layer over a backend method).
 *
 * A read that fails is a finding (`MEDIA_UNREADABLE`, `DEVICE_AUDIT_ERROR`),
 * never an empty list: unknown is not absent (D315, D393).
 *
 * Reading a finding, and the hard rule to LOOK at a flagged track's media before
 * claiming a fix: `.claude/skills/audit-debug-tracks/SKILL.md`.
 */
import { createHash } from 'node:crypto'
import type {
  AuditTracksMediaResult,
  IScopedLogger,
  MediaFileInfo,
  Track,
  TrackProjection,
  TrackFinding,
  TrackFindingCode,
  TrackMediaAudit,
} from '@dominevo/types'
import { TRACK_FINDING_CODES } from '@dominevo/types'

export const THRESHOLDS = {
  lastFrameStaleMs: 2_000,
  mediaCoverageMin: 0.5,
  longTrackMs: 5_000,
  betterShotRatio: 1.5,
  edgeFraction: 0.01,
  faceMinTrackMs: 3_000,
  plateMinTrackMs: 2_000,
  fragmentMaxMs: 1_500,
  fragmentNeighborWindowMs: 15_000,
} as const

/** Native sensor width the face-size estimate scales to (4K). */
const NATIVE_WIDTH_PX = 3_840
/** Rough facial height as a fraction of a standing person's bbox height. */
const FACE_FRACTION_DENOMINATOR = 7

/** The slice of a {@link Track} the rules read (a spec builds one without the whole record). */
export interface AuditedTrack {
  readonly trackId: string
  readonly deviceId: number
  readonly className: string
  readonly source?: Track['source']
  readonly firstSeen: number
  readonly lastSeen: number
  readonly state?: string
  readonly active?: boolean
  readonly positions: readonly {
    readonly timestamp: number
    readonly bbox: {
      readonly x: number
      readonly y: number
      readonly w: number
      readonly h: number
    }
  }[]
  readonly envelope?: { readonly maxX?: number; readonly maxY?: number } | undefined
}

/** The slice of a media index row the rules read. */
export interface AuditedMedia {
  readonly kind: string
  readonly timestamp: number
}

interface Box {
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
}

export const isSynthetic = (t: AuditedTrack): boolean =>
  t.trackId.startsWith('pa-synth-') || t.source === 'sensor' || t.className === 'switch'

/** Detection-grid dimensions, estimated from positions and the normalised envelope. */
export function frameDims(track: AuditedTrack): { readonly W: number; readonly H: number } {
  let maxX = 0
  let maxY = 0
  for (const p of track.positions) {
    maxX = Math.max(maxX, p.bbox.x + p.bbox.w)
    maxY = Math.max(maxY, p.bbox.y + p.bbox.h)
  }
  const env = track.envelope
  const W = env?.maxX !== undefined && env.maxX > 0.05 ? maxX / env.maxX : Math.max(640, maxX)
  const H = env?.maxY !== undefined && env.maxY > 0.05 ? maxY / env.maxY : Math.max(360, maxY)
  return { W, H }
}

export function touchesEdge(b: Box, W: number, H: number): boolean {
  const f = THRESHOLDS.edgeFraction
  return b.x <= W * f || b.y <= H * f || b.x + b.w >= W * (1 - f) || b.y + b.h >= H * (1 - f)
}

export interface EnrichmentProbe {
  /** `null`: not checked (the track did not qualify). */
  readonly face: 'held' | 'missing' | null
  readonly plate: 'held' | 'missing' | null
}

export interface AnalyzeInput {
  readonly track: AuditedTrack
  /** The other tracks of the same camera and window, for fragment detection. */
  readonly siblings: readonly AuditedTrack[]
  /** `null` = media could not be read (every media finding is then UNKNOWN). */
  readonly media: readonly AuditedMedia[] | null
  /** firstFrame/lastFrame byte-identical; `null` = not determined. */
  readonly ffEqualsLf: boolean | null
  readonly enrichment: EnrichmentProbe
  /** The checks the reader could NOT run (a failed read): named, so the track is not reported clean. */
  readonly unverified: readonly string[]
}

const seconds = (ms: number): string => (ms / 1000).toFixed(1)

function faceVerdict(track: AuditedTrack, W: number, dur: number): string {
  const maxH = Math.max(...track.positions.map((p) => p.bbox.h), 0)
  const detPx = maxH / FACE_FRACTION_DENOMINATOR
  const nativePx = detPx * (NATIVE_WIDTH_PX / W)
  const verdict =
    nativePx >= 60
      ? 'UNEXPECTED — well above native gate, investigate detector/step'
      : nativePx >= 30
        ? 'borderline vs native gate'
        : 'likely below native gate (expected miss)'
  return `no face held for ${seconds(dur)}s; est. face ~${detPx.toFixed(0)}px detection-space (~${nativePx.toFixed(0)}px native) — ${verdict}`
}

/** The audit rules for one track. Pure: same input, same findings. */
export function analyzeTrack(input: AnalyzeInput): TrackFinding[] {
  const { track, media } = input
  const findings: TrackFinding[] = []
  const flag = (code: TrackFindingCode, detail: string): void => {
    findings.push({
      deviceId: track.deviceId,
      trackId: track.trackId,
      className: track.className,
      code,
      detail,
    })
  }
  if (media === null) {
    flag(
      'MEDIA_UNREADABLE',
      'media index could not be read — media findings are unknown, not absent',
    )
    return findings
  }
  const dur = track.lastSeen - track.firstSeen
  const pos = track.positions
  const { W, H } = frameDims(track)
  const closed = track.active !== true
  const ofKind = (kind: string): AuditedMedia | undefined => media.find((m) => m.kind === kind)
  const ff = ofKind('firstFrame')
  const lf = ofKind('lastFrame')
  const thumb = ofKind('thumbnail')

  if (media.length === 0)
    flag('ZERO_MEDIA', `dur=${dur}ms positions=${pos.length} state=${track.state}`)
  if (closed && media.length > 0) {
    if (!ff) flag('MISSING_FIRSTFRAME', `dur=${dur}ms media=${media.length}`)
    if (!lf) flag('MISSING_LASTFRAME', `dur=${dur}ms media=${media.length}`)
    if (!thumb) flag('MISSING_THUMBNAIL', `dur=${dur}ms media=${media.length}`)
  }
  if (input.ffEqualsLf === true) flag('FF_EQ_LF', 'firstFrame and lastFrame byte-identical')

  if (closed && lf && track.lastSeen - lf.timestamp > THRESHOLDS.lastFrameStaleMs) {
    flag('LASTFRAME_STALE', `lastFrame ${seconds(track.lastSeen - lf.timestamp)}s before close`)
  }
  if (closed && dur >= THRESHOLDS.longTrackMs && media.length > 0) {
    const lastMediaTs = Math.max(...media.map((m) => m.timestamp))
    const coverage = (lastMediaTs - track.firstSeen) / dur
    if (coverage < THRESHOLDS.mediaCoverageMin) {
      flag(
        'MEDIA_STOPPED_EARLY',
        `captures ceased at ${(coverage * 100).toFixed(0)}% of a ${seconds(dur)}s track`,
      )
    }
  }

  if (thumb && pos.length > 2) {
    const atThumb = pos.reduce((best, p) =>
      Math.abs(p.timestamp - thumb.timestamp) < Math.abs(best.timestamp - thumb.timestamp)
        ? p
        : best,
    )
    const areaAtThumb = atThumb.bbox.w * atThumb.bbox.h
    if (touchesEdge(atThumb.bbox, W, H)) {
      flag(
        'BEST_AT_EDGE',
        `bbox ${JSON.stringify(atThumb.bbox)} touches frame edge at capture (grid ~${W.toFixed(0)}x${H.toFixed(0)}) — letterbox/cut risk`,
      )
    }
    let better: { area: number; at: number } | null = null
    for (const p of pos) {
      if (p.timestamp <= thumb.timestamp) continue
      const area = p.bbox.w * p.bbox.h
      if (area >= areaAtThumb * THRESHOLDS.betterShotRatio && !touchesEdge(p.bbox, W, H)) {
        if (!better || area > better.area) better = { area, at: p.timestamp }
      }
    }
    if (better) {
      flag(
        'BEST_SHOT_STALE',
        `thumbnail@+${seconds(thumb.timestamp - track.firstSeen)}s area=${areaAtThumb.toFixed(0)}; in-frame area=${better.area.toFixed(0)} (${(better.area / areaAtThumb).toFixed(1)}x) existed @+${seconds(better.at - track.firstSeen)}s`,
      )
    }
  }

  if (closed && pos.length > 2) {
    const last = pos[pos.length - 1]!
    if (!touchesEdge(last.bbox, W, H) && dur >= THRESHOLDS.fragmentMaxMs) {
      flag(
        'ENDED_MID_FRAME',
        `last bbox ${JSON.stringify(last.bbox)} well inside ~${W.toFixed(0)}x${H.toFixed(0)} — early loss suspect (dur=${seconds(dur)}s)`,
      )
    }
  }
  if (closed && dur <= THRESHOLDS.fragmentMaxMs && track.state === 'entered') {
    const sibling = input.siblings.find(
      (o) =>
        o.trackId !== track.trackId &&
        o.className === track.className &&
        Math.abs(o.firstSeen - track.lastSeen) <= THRESHOLDS.fragmentNeighborWindowMs,
    )
    flag(
      'FRAGMENT_SUSPECT',
      `dur=${dur}ms never confirmed${sibling ? `; same-class sibling ${sibling.trackId.slice(0, 8)} within ${THRESHOLDS.fragmentNeighborWindowMs / 1000}s` : ''}`,
    )
  }

  if (input.enrichment.face === 'missing') flag('FACE_EXPECTED_MISSING', faceVerdict(track, W, dur))
  if (input.enrichment.plate === 'missing') {
    flag('PLATE_EXPECTED_MISSING', `no plate for ${seconds(dur)}s vehicle track`)
  }
  if (input.unverified.length > 0) {
    flag(
      'UNVERIFIED',
      `could not check: ${input.unverified.join(', ')} — absent findings are unknown`,
    )
  }
  return findings
}

export function qualifiesForFace(track: AuditedTrack, faceDevices: ReadonlySet<number>): boolean {
  return (
    track.className === 'person' &&
    faceDevices.has(track.deviceId) &&
    track.lastSeen - track.firstSeen >= THRESHOLDS.faceMinTrackMs
  )
}

export function qualifiesForPlate(track: AuditedTrack, plateDevices: ReadonlySet<number>): boolean {
  return (
    track.className === 'vehicle' &&
    plateDevices.has(track.deviceId) &&
    track.lastSeen - track.firstSeen >= THRESHOLDS.plateMinTrackMs
  )
}

// ---------------------------------------------------------------------------
// the reader

const PAGE = 200
const MAX_PAGES = 30

/** What the window read asks of the track store (the real `TrackStore` satisfies it). */
export interface AuditTrackReader {
  getActiveByTrack(trackId: string): AuditedTrack | null
  getPersistedByTrackId(trackId: string): Promise<AuditedTrack | null>
  queryRecent(params: {
    deviceIds: readonly number[]
    since?: number
    until?: number
    limit?: number
    cursor?: string
    projection?: TrackProjection
    excludeStationaryPromotions?: boolean
  }): Promise<{ tracks: readonly AuditedTrack[]; nextCursor: string | null }>
}

/** What the first==last comparison asks of the media store. */
export interface AuditBytesReader {
  getBytesById(mediaId: number): Promise<{ readonly bytes: Buffer } | null>
}

/** Lazy accessors: the stores are late-bound (built in `onInitialize`). */
export interface TrackMediaAuditorDeps {
  readonly trackStore: () => AuditTrackReader | null
  /** `null` = the media store is not ready (every track then reads as MEDIA_UNREADABLE). */
  readonly mediaBytes: () => AuditBytesReader | null
  /** The track's media index rows (the facade's `listTrackMedia`). Throws when unreadable. */
  readonly listTrackMedia: (input: {
    trackId: string
    deviceId: number
  }) => Promise<readonly MediaFileInfo[]>
  /** Whether the face / plate gallery holds a row for the track. Throws when unreadable. */
  readonly hasFace: (deviceId: number, trackId: string) => Promise<boolean>
  readonly hasPlate: (deviceId: number, trackId: string) => Promise<boolean>
  readonly logger: () => IScopedLogger
}

export interface AuditWindowInput {
  readonly deviceIds: readonly number[]
  readonly since: number
  readonly until: number
  readonly faceDevices?: readonly number[] | undefined
  readonly plateDevices?: readonly number[] | undefined
  readonly maxTracks: number
}

interface WindowListing {
  readonly tracks: readonly AuditedTrack[]
  /** The page bound stopped the listing: tracks beyond it were never seen. */
  readonly capped: boolean
}

const sha1 = (bytes: Buffer): string => createHash('sha1').update(bytes).digest('hex')

export class TrackMediaAuditor {
  constructor(private readonly deps: TrackMediaAuditorDeps) {}

  /** `null` = could not be read (reported as MEDIA_UNREADABLE by the rules). */
  private async readMedia(track: AuditedTrack): Promise<readonly MediaFileInfo[] | null> {
    try {
      return this.deps.mediaBytes() === null
        ? null
        : await this.deps.listTrackMedia({ trackId: track.trackId, deviceId: track.deviceId })
    } catch (err) {
      this.deps.logger().warn('track media audit: media index unreadable', {
        tags: { deviceId: track.deviceId },
        meta: { trackId: track.trackId, error: String(err) },
      })
      return null
    }
  }

  /**
   * Equal sizes make identical bytes possible; only then are the two blobs read
   * and hashed. `'unreadable'` = the bytes could not be read (not "different").
   */
  private async firstEqualsLast(
    track: AuditedTrack,
    media: readonly MediaFileInfo[],
  ): Promise<boolean | null | 'unreadable'> {
    const ff = media.find((m) => m.kind === 'firstFrame')
    const lf = media.find((m) => m.kind === 'lastFrame')
    const store = this.deps.mediaBytes()
    if (!ff || !lf) return null
    if (ff.sizeBytes !== lf.sizeBytes) return false
    if (store === null) return 'unreadable'
    try {
      const [a, b] = await Promise.all([
        store.getBytesById(ff.mediaId),
        store.getBytesById(lf.mediaId),
      ])
      return a && b ? sha1(a.bytes) === sha1(b.bytes) : 'unreadable'
    } catch (err) {
      this.deps.logger().warn('track media audit: first/last bytes unreadable', {
        tags: { deviceId: track.deviceId },
        meta: { trackId: track.trackId, error: String(err) },
      })
      return 'unreadable'
    }
  }

  /** `unknown` on a failed read: the caller names it as unverified. */
  private async probe(
    read: (deviceId: number, trackId: string) => Promise<boolean>,
    track: AuditedTrack,
  ): Promise<'held' | 'missing' | 'unknown'> {
    try {
      return (await read(track.deviceId, track.trackId)) ? 'held' : 'missing'
    } catch (err) {
      this.deps.logger().warn('track media audit: enrichment probe unreadable', {
        tags: { deviceId: track.deviceId },
        meta: { trackId: track.trackId, error: String(err) },
      })
      return 'unknown'
    }
  }

  /** The rules over one track, with every read the context allows. */
  private async analyze(
    track: AuditedTrack,
    ctx: {
      readonly siblings: readonly AuditedTrack[]
      readonly faceDevices: ReadonlySet<number>
      readonly plateDevices: ReadonlySet<number>
    },
  ): Promise<TrackFinding[]> {
    const unverified: string[] = []
    const media = await this.readMedia(track)
    const compared = media ? await this.firstEqualsLast(track, media) : null
    if (compared === 'unreadable') unverified.push('firstFrame/lastFrame byte comparison')
    let face: EnrichmentProbe['face'] = null
    if (qualifiesForFace(track, ctx.faceDevices)) {
      const got = await this.probe(this.deps.hasFace, track)
      if (got === 'unknown') unverified.push('face gallery probe')
      else face = got
    }
    let plate: EnrichmentProbe['plate'] = null
    if (qualifiesForPlate(track, ctx.plateDevices)) {
      const got = await this.probe(this.deps.hasPlate, track)
      if (got === 'unknown') unverified.push('plate gallery probe')
      else plate = got
    }
    return analyzeTrack({
      track,
      siblings: ctx.siblings,
      media,
      ffEqualsLf: compared === 'unreadable' ? null : compared,
      enrichment: { face, plate },
      unverified,
    })
  }

  /** One track, no sibling or enrichment context (the single-track ask). */
  async auditTrack(input: { deviceId: number; trackId: string }): Promise<TrackMediaAudit> {
    const store = this.deps.trackStore()
    if (store === null) throw new Error('track store is not ready')
    const track =
      store.getActiveByTrack(input.trackId) ?? (await store.getPersistedByTrackId(input.trackId))
    const base = { deviceId: input.deviceId, trackId: input.trackId }
    if (track === null || track.deviceId !== input.deviceId) {
      return { ...base, found: false, findings: [] }
    }
    const findings = await this.analyze(track, {
      siblings: [],
      faceDevices: new Set(),
      plateDevices: new Set(),
    })
    return { ...base, found: true, findings }
  }

  private async listWindow(
    store: AuditTrackReader,
    deviceId: number,
    since: number,
    until: number,
  ): Promise<WindowListing> {
    const out: AuditedTrack[] = []
    let cursor: string | undefined
    let capped = true
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const res = await store.queryRecent({
        deviceIds: [deviceId],
        since,
        until,
        limit: PAGE,
        projection: 'full',
        excludeStationaryPromotions: true,
        ...(cursor ? { cursor } : {}),
      })
      out.push(...res.tracks)
      cursor = res.nextCursor ?? undefined
      if (!cursor || res.tracks.length === 0) {
        capped = false
        break
      }
    }
    if (capped) {
      this.deps.logger().warn('track media audit: window listing hit the page bound', {
        tags: { deviceId },
        meta: { pages: MAX_PAGES, listed: out.length },
      })
    }
    return {
      tracks: out.filter((t) => t.firstSeen >= since && t.firstSeen <= until && !isSynthetic(t)),
      capped,
    }
  }

  /** The audit over a window of cameras. */
  async auditWindow(input: AuditWindowInput): Promise<AuditTracksMediaResult> {
    const store = this.deps.trackStore()
    if (store === null) throw new Error('track store is not ready')
    const ctx = {
      faceDevices: new Set(input.faceDevices ?? []),
      plateDevices: new Set(input.plateDevices ?? []),
    }
    const findings: TrackFinding[] = []
    let audited = 0
    let truncated = false
    const flagged = new Set<string>()

    for (const deviceId of input.deviceIds) {
      let listing: WindowListing
      try {
        listing = await this.listWindow(store, deviceId, input.since, input.until)
      } catch (err) {
        this.deps.logger().warn('track media audit: camera tracks unreadable', {
          tags: { deviceId },
          meta: { error: String(err) },
        })
        findings.push({
          deviceId,
          trackId: '-',
          className: '-',
          code: 'DEVICE_AUDIT_ERROR',
          detail: err instanceof Error ? err.message : String(err),
        })
        continue
      }
      // Truncated = tracks were actually left unaudited: the page bound hid some,
      // or the track budget ran out with tracks still to read. A camera with
      // nothing in the window costs no budget and truncates nothing.
      if (listing.capped) truncated = true
      for (const track of listing.tracks) {
        if (audited >= input.maxTracks) {
          truncated = true
          break
        }
        audited += 1
        const found = await this.analyze(track, { siblings: listing.tracks, ...ctx })
        if (found.length > 0) flagged.add(track.trackId)
        findings.push(...found)
      }
    }

    const summary: Record<string, number> = {}
    for (const f of findings) summary[f.code] = (summary[f.code] ?? 0) + 1
    const order = (code: TrackFindingCode): number => TRACK_FINDING_CODES.indexOf(code)
    return {
      window: { since: input.since, until: input.until },
      tracksAudited: audited,
      truncated,
      summary,
      findings: findings.toSorted((a, b) => order(a.code) - order(b.code)),
      cleanTracks: audited - flagged.size,
    }
  }
}
