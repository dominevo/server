/**
 * media-model — the viewer's reading of the `media-library` capability answers.
 *
 * The router for a capability newer than the pinned SDK is reached through the
 * defensive `capQuery` (see `data/cap-query.ts`), so every answer arrives as
 * `unknown`. Each parser validates the shape at the boundary and returns `null`
 * for a row it cannot read: a malformed row is dropped, never rendered half-empty.
 *
 * The types are the capability's own (`@dominevo/types`, type-only import), so a
 * schema change on the hub is a compile error here.
 */
import { parseProgressDevice } from './media-continuity.js'
import type {
  MediaContinueEntry,
  MediaCastMember,
  MediaItemDetail,
  MediaItemDetails,
  MediaItemKind,
  MediaItemPage,
  MediaItemSummary,
  MediaPerson,
  MediaProgress,
  MediaRecentEntry,
  MediaRecentReason,
  MediaSeason,
  MediaWatchState,
  StreamingProvider,
  StreamingTitle,
} from '@dominevo/types'

export type {
  MediaContinueEntry,
  MediaCastMember,
  MediaItemDetail,
  MediaItemDetails,
  MediaItemKind,
  MediaItemPage,
  MediaItemSummary,
  MediaPerson,
  MediaProgress,
  MediaRecentEntry,
  MediaSeason,
  StreamingProvider,
  StreamingTitle,
}

type Wire = Readonly<Record<string, unknown>>

function isWire(v: unknown): v is Wire {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function int(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? Math.trunc(v) : null
}

function num(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null
}

function str(v: unknown): string | null {
  return typeof v === 'string' ? v : null
}

function isKind(v: unknown): v is MediaItemKind {
  return v === 'series' || v === 'movie' || v === 'episode' || v === 'album' || v === 'video'
}

export function parseProgress(raw: unknown): MediaProgress | null {
  if (!isWire(raw)) return null
  const itemId = str(raw.itemId)
  const positionMs = int(raw.positionMs)
  const durationMs = int(raw.durationMs)
  const updatedAt = int(raw.updatedAt)
  if (itemId === null || positionMs === null || durationMs === null || updatedAt === null)
    return null
  return {
    itemId,
    positionMs,
    durationMs,
    updatedAt,
    watched: raw.watched === true,
    device: parseProgressDevice(raw.device),
    // the hub's own judgement that the device is still reporting; left out by a hub that makes none
    ...(raw.recent === true ? { recent: true } : {}),
  }
}

/** A list row that may carry the episode's overview once the hub's list returns it. */
export type MediaSummaryRow = MediaItemSummary & { readonly overview?: string | null }

function isWatchState(value: unknown): value is MediaWatchState {
  return value === 'unwatched' || value === 'inProgress' || value === 'watched'
}

export function parseSummary(raw: unknown): MediaSummaryRow | null {
  if (!isWire(raw)) return null
  const id = str(raw.id)
  const title = str(raw.title)
  const addedAt = int(raw.addedAt)
  if (id === null || title === null || addedAt === null || !isKind(raw.kind)) return null
  return {
    id,
    kind: raw.kind,
    title,
    year: int(raw.year),
    seriesId: str(raw.seriesId),
    ...(str(raw.albumId) !== null ? { albumId: str(raw.albumId) } : {}),
    ...(int(raw.publishedAt) !== null ? { publishedAt: int(raw.publishedAt) } : {}),
    seasonNumber: int(raw.seasonNumber),
    episodeNumber: int(raw.episodeNumber),
    posterPath: str(raw.posterPath),
    addedAt,
    durationMs: int(raw.durationMs),
    playable: raw.playable === true,
    progress: parseProgress(raw.progress),
    overview: str(raw.overview),
    ...(raw.watchlisted === true || raw.watchlisted === false
      ? { watchlisted: raw.watchlisted }
      : {}),
    ...(isWatchState(raw.watchState) ? { watchState: raw.watchState } : {}),
  }
}

export function parseSummaryList(raw: unknown): readonly MediaSummaryRow[] {
  if (!Array.isArray(raw)) return []
  const out: MediaSummaryRow[] = []
  for (const row of raw) {
    const item = parseSummary(row)
    if (item !== null) out.push(item)
  }
  return out
}

function parseRecentReason(v: unknown): MediaRecentReason {
  return v === 'newEpisodes' ? 'newEpisodes' : 'new'
}

/** The "recently added" row: each summary with why it is there; an answer without a reason reads as `new`. */
export function parseRecentList(raw: unknown): readonly MediaRecentEntry[] {
  if (!Array.isArray(raw)) return []
  const out: MediaRecentEntry[] = []
  for (const row of raw) {
    const item = parseSummary(row)
    if (item === null || !isWire(row)) continue
    const target = isWire(row.targetEpisode) ? row.targetEpisode : null
    const reason = parseRecentReason(row.reason)
    const targetId = target === null ? null : str(target.itemId)
    const count = int(row.newEpisodeCount)
    out.push({
      ...item,
      reason,
      newEpisodeCount: reason === 'newEpisodes' && count !== null && count > 0 ? count : null,
      targetEpisode:
        reason === 'newEpisodes' && target !== null && targetId !== null
          ? {
              itemId: targetId,
              seasonNumber: int(target.seasonNumber),
              episodeNumber: int(target.episodeNumber),
            }
          : null,
    })
  }
  return out
}

/** A page answer; `null` when the hub answered with something that is not a page. */
export function parsePage(raw: unknown): MediaItemPage | null {
  if (!isWire(raw) || !Array.isArray(raw.items)) return null
  const items = parseSummaryList(raw.items)
  return { items, total: int(raw.total) ?? items.length }
}

export function parseSeasons(raw: unknown): readonly MediaSeason[] {
  if (!Array.isArray(raw)) return []
  const out: MediaSeason[] = []
  for (const row of raw) {
    if (!isWire(row)) continue
    const seasonNumber = int(row.seasonNumber)
    const episodeCount = int(row.episodeCount)
    if (seasonNumber === null || episodeCount === null) continue
    out.push({
      seasonNumber,
      episodeCount,
      watchedCount: int(row.watchedCount) ?? 0,
      posterUrl: str(row.posterUrl),
    })
  }
  return out
}

export function parseContinue(raw: unknown): readonly MediaContinueEntry[] {
  if (!Array.isArray(raw)) return []
  const out: MediaContinueEntry[] = []
  for (const row of raw) {
    if (!isWire(row)) continue
    const item = parseSummary(row.item)
    const progress = parseProgress(row.progress)
    if (item !== null && progress !== null) {
      out.push({ item, progress, upNext: row.upNext === true })
    }
  }
  return out
}

export function parseDetail(raw: unknown): MediaItemDetail | null {
  const base = parseSummary(raw)
  if (base === null || !isWire(raw)) return null
  const ids = isWire(raw.ids) ? raw.ids : {}
  return {
    ...base,
    overview: str(raw.overview),
    ids: { tvdb: int(ids.tvdb), tmdb: int(ids.tmdb), imdb: str(ids.imdb) },
    fanartPath: str(raw.fanartPath),
    playPath: str(raw.playPath),
    file: parseFile(raw.file),
    chapters: parseChapters(raw.chapters),
    externalSubtitles: parseExternalSubtitles(raw.externalSubtitles),
    trickplay: parseTrickplay(raw.trickplay),
    markers: parseMarkers(raw.markers),
  }
}

export interface MediaPlaybackLinks {
  readonly video: string
  /** Hub-relative subtitle link per sidecar id. */
  readonly subtitles: Readonly<Record<string, string>>
  readonly expiresAt: number
}

/** The answer of `getPlaybackLinks`; `null` when the hub named no file or the shape is not links. */
export function parsePlaybackLinks(raw: unknown): MediaPlaybackLinks | null {
  if (!isWire(raw)) return null
  const video = str(raw.video)
  const expiresAt = num(raw.expiresAt)
  if (video === null || expiresAt === null) return null
  const subtitles: Record<string, string> = {}
  if (isWire(raw.subtitles))
    for (const [id, link] of Object.entries(raw.subtitles)) {
      const url = str(link)
      if (url !== null) subtitles[id] = url
    }
  return { video, subtitles, expiresAt }
}

function parseMarkers(raw: unknown): MediaItemDetail['markers'] {
  if (!isWire(raw)) return { intro: null, credits: null }
  const intro = isWire(raw.intro) ? raw.intro : null
  const credits = isWire(raw.credits) ? raw.credits : null
  const introStart = intro === null ? null : num(intro.startSec)
  const introEnd = intro === null ? null : num(intro.endSec)
  const creditsStart = credits === null ? null : num(credits.startSec)
  return {
    intro:
      introStart === null || introEnd === null ? null : { startSec: introStart, endSec: introEnd },
    credits: creditsStart === null ? null : { startSec: creditsStart },
  }
}

function parseChapters(raw: unknown): MediaItemDetail['chapters'] {
  if (!Array.isArray(raw)) return []
  return raw.flatMap((c) => {
    if (!isWire(c)) return []
    const startSec = num(c.startSec)
    const endSec = num(c.endSec)
    return startSec === null || endSec === null ? [] : [{ startSec, endSec, title: str(c.title) }]
  })
}

function isSubtitleFormat(v: unknown): v is MediaItemDetail['externalSubtitles'][number]['format'] {
  return v === 'srt' || v === 'vtt' || v === 'ass' || v === 'ssa'
}

function parseExternalSubtitles(raw: unknown): MediaItemDetail['externalSubtitles'] {
  if (!Array.isArray(raw)) return []
  return raw.flatMap((e) => {
    if (!isWire(e)) return []
    const id = str(e.id)
    const path = str(e.path)
    const label = str(e.label)
    if (id === null || path === null || label === null || !isSubtitleFormat(e.format)) return []
    return [
      { id, language: str(e.language), forced: e.forced === true, format: e.format, label, path },
    ]
  })
}

function parseTrickplay(raw: unknown): MediaItemDetail['trickplay'] {
  if (!isWire(raw)) return null
  const status = raw.status
  if (
    status !== 'ready' &&
    status !== 'pending' &&
    status !== 'failed' &&
    status !== 'skipped' &&
    status !== 'disabled'
  ) {
    return null
  }
  return { status, path: str(raw.path) }
}

function parseFile(raw: unknown): MediaItemDetail['file'] {
  if (!isWire(raw)) return null
  const streams = Array.isArray(raw.streams) ? raw.streams : []
  return {
    container: str(raw.container),
    sizeBytes: int(raw.sizeBytes) ?? 0,
    durationMs: int(raw.durationMs),
    probed: raw.probed === true,
    streams: streams.flatMap((s) => {
      if (!isWire(s)) return []
      const index = int(s.index)
      const codec = str(s.codec)
      const kind = s.kind
      if (
        index === null ||
        codec === null ||
        (kind !== 'video' && kind !== 'audio' && kind !== 'subtitle')
      )
        return []
      const hdr = s.hdr
      return [
        {
          index,
          kind,
          codec,
          profile: str(s.profile),
          language: str(s.language),
          channels: int(s.channels),
          bitDepth: int(s.bitDepth),
          hdr: hdr === 'hdr10' || hdr === 'hlg' || hdr === 'dolby-vision' ? hdr : null,
          width: int(s.width),
          height: int(s.height),
          isDefault: s.isDefault === true,
          isForced: s.isForced === true,
          // absent from a hub that does not read them
          title: str(s.title),
          isHearingImpaired: s.isHearingImpaired === true,
        },
      ]
    }),
  }
}

function parsePerson(raw: unknown): MediaPerson | null {
  if (!isWire(raw)) return null
  const id = int(raw.id)
  const name = str(raw.name)
  if (id === null || name === null || name.trim().length === 0) return null
  return { id, name, photoPath: str(raw.photoPath) }
}

function parsePeople(raw: unknown): readonly MediaPerson[] {
  if (!Array.isArray(raw)) return []
  return raw.flatMap((r) => parsePerson(r) ?? [])
}

function parseCast(raw: unknown): readonly MediaCastMember[] {
  if (!Array.isArray(raw)) return []
  const out: MediaCastMember[] = []
  for (const r of raw) {
    const person = parsePerson(r)
    if (person === null || !isWire(r)) continue
    out.push({ ...person, character: str(r.character), order: int(r.order) ?? 0 })
  }
  return out.sort((a, b) => a.order - b.order)
}

/** The credits and facts of one item; `null` when the hub has none yet or answered something unreadable. */
export function parseItemDetails(raw: unknown): MediaItemDetails | null {
  if (!isWire(raw)) return null
  const itemId = str(raw.itemId)
  if (itemId === null) return null
  const trailer = str(raw.trailerUrl)
  return {
    itemId,
    genres: Array.isArray(raw.genres)
      ? raw.genres.flatMap((g) => (typeof g === 'string' && g.length > 0 ? [g] : []))
      : [],
    runtimeMinutes: int(raw.runtimeMinutes),
    certification: str(raw.certification),
    creators: parsePeople(raw.creators),
    directors: parsePeople(raw.directors),
    writers: parsePeople(raw.writers),
    cast: parseCast(raw.cast),
    guestStars: parseCast(raw.guestStars),
    ...(isWebLink(trailer) ? { trailerUrl: trailer } : {}),
  }
}

function parseStreamingProvider(raw: unknown): StreamingProvider | null {
  if (!isWire(raw)) return null
  const id = int(raw.id)
  const name = str(raw.name)
  if (id === null || name === null || name === '') return null
  return { id, name, logoUrl: str(raw.logoUrl), searchUrl: str(raw.searchUrl) }
}

function parseStreamingTitle(raw: unknown): StreamingTitle | null {
  if (!isWire(raw)) return null
  const tmdbId = int(raw.tmdbId)
  const title = str(raw.title)
  const kind = raw.kind
  if (tmdbId === null || title === null || (kind !== 'series' && kind !== 'movie')) return null
  // `null` is "could not be read", which is not the same as an empty list: it stays null.
  let providers: StreamingProvider[] | null = null
  if (Array.isArray(raw.providers)) {
    providers = []
    for (const entry of raw.providers) {
      const provider = parseStreamingProvider(entry)
      if (provider !== null) providers.push(provider)
    }
  }
  return {
    kind,
    tmdbId,
    title,
    year: int(raw.year),
    posterUrl: str(raw.posterUrl),
    providers,
    watchLink: str(raw.watchLink),
  }
}

/** The titles found outside the library; a row that cannot be read is dropped. */
export function parseStreamingList(raw: unknown): readonly StreamingTitle[] {
  if (!Array.isArray(raw)) return []
  const out: StreamingTitle[] = []
  for (const row of raw) {
    const title = parseStreamingTitle(row)
    if (title !== null) out.push(title)
  }
  return out
}

/** A link is opened only when it is a plain web address: a title row is data from outside. */
export function isWebLink(link: string | null): link is string {
  return link !== null && /^https?:\/\//i.test(link)
}
