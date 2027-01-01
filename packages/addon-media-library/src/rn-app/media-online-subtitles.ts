/**
 * media-online-subtitles — the pure part of the online subtitle search: what the hub's answers look
 * like on this side, the language a search asks for, the order of the results, the quota line, and the
 * one place a typed `OpenSubtitlesError` code is turned into a message key and the action that fixes it.
 */
import { languageName, normalizeLanguage } from './media-tracks.js'
import type { ExternalSubtitle } from './media-subtitles.js'

/** One subtitle the provider offers (`SubtitleSearchResult` of the capability). */
export interface OnlineSubtitle {
  readonly id: string
  readonly fileId: number
  readonly language: string
  readonly release: string
  readonly hearingImpaired: boolean
  readonly downloadCount: number
  readonly hashMatch: boolean
}

/** The operator's own account: downloads go without login unless it is `set`. */
export type OnlineAccountState = 'none' | 'set' | 'refused'

/** The downloads a day the service gives without login. */
export const ANONYMOUS_DAILY_DOWNLOADS = 5

/** The allowance as the hub last heard it; `null` fields are unknown, never zero. */
export interface OnlineQuota {
  readonly configured: boolean
  readonly account: OnlineAccountState
  readonly remaining: number | null
  readonly resetAt: number | null
}

const isRecord = (raw: unknown): raw is Readonly<Record<string, unknown>> =>
  typeof raw === 'object' && raw !== null

function parseResult(raw: unknown): OnlineSubtitle | null {
  if (!isRecord(raw)) return null
  const { id, fileId, language, release, hearingImpaired, downloadCount, hashMatch } = raw
  if (
    typeof id !== 'string' ||
    typeof fileId !== 'number' ||
    typeof language !== 'string' ||
    typeof release !== 'string' ||
    typeof downloadCount !== 'number'
  ) {
    return null
  }
  return {
    id,
    fileId,
    language,
    release,
    hearingImpaired: hearingImpaired === true,
    downloadCount,
    hashMatch: hashMatch === true,
  }
}

/** The results, best first: a file cut for this exact release, then the most downloaded. */
export function parseOnlineResults(raw: unknown): readonly OnlineSubtitle[] {
  if (!Array.isArray(raw)) throw new Error('unreadable subtitle results')
  const rows = raw.flatMap((entry: unknown) => {
    const row = parseResult(entry)
    return row === null ? [] : [row]
  })
  return [...rows].sort(
    (a, b) => Number(b.hashMatch) - Number(a.hashMatch) || b.downloadCount - a.downloadCount,
  )
}

export function parseOnlineQuota(raw: unknown): OnlineQuota {
  if (
    !isRecord(raw) ||
    typeof raw.configured !== 'boolean' ||
    (raw.account !== 'none' && raw.account !== 'set' && raw.account !== 'refused')
  ) {
    throw new Error('unreadable quota')
  }
  return {
    configured: raw.configured,
    account: raw.account,
    remaining: typeof raw.remaining === 'number' ? raw.remaining : null,
    resetAt: typeof raw.resetAt === 'number' ? raw.resetAt : null,
  }
}

/** The track a download answers: the sidecar the hub now serves. */
export function parseFetchedSubtitle(raw: unknown): ExternalSubtitle {
  if (
    !isRecord(raw) ||
    typeof raw.id !== 'string' ||
    typeof raw.label !== 'string' ||
    typeof raw.path !== 'string' ||
    typeof raw.forced !== 'boolean' ||
    (raw.language !== null && typeof raw.language !== 'string') ||
    (raw.format !== 'srt' && raw.format !== 'ass' && raw.format !== 'ssa' && raw.format !== 'vtt')
  ) {
    throw new Error('unreadable subtitle track')
  }
  return {
    id: raw.id,
    label: raw.label,
    path: raw.path,
    forced: raw.forced,
    language: raw.language,
    format: raw.format,
  }
}

/** The language a search asks for: the stored subtitle preference, else the app's language. */
export function searchLanguage(preferred: string, appLanguage: string): string {
  return normalizeLanguage(preferred) ?? normalizeLanguage(appLanguage) ?? 'en'
}

/** "1.2k" past a thousand, so a count never crowds the release name. */
export function formatCount(count: number): string {
  if (count < 1000) return String(count)
  const thousands = Math.round(count / 100) / 10
  return `${Number.isInteger(thousands) ? thousands.toFixed(0) : thousands.toFixed(1)}k`
}

/** "Italiano · 1.2k", plus "HI" for a file made for the hearing impaired. */
export function resultMeta(
  row: OnlineSubtitle,
  locale: string,
  hearingImpairedTag: string,
): string {
  const language = languageName(row.language, locale) ?? row.language.toUpperCase()
  const parts = [language, formatCount(row.downloadCount)]
  if (row.hearingImpaired) parts.push(hearingImpairedTag)
  return parts.join(' · ')
}

export type SubtitleErrorCode =
  | 'not-configured'
  | 'quota-exhausted'
  | 'rate-limited'
  | 'not-found'
  | 'rejected'
  | 'upstream'
  | 'save-failed'
  | 'unknown'

const CODES: readonly Exclude<SubtitleErrorCode, 'unknown'>[] = [
  'not-configured',
  'quota-exhausted',
  'rate-limited',
  'not-found',
  'rejected',
  'upstream',
  'save-failed',
]

/** The hub refuses with a code-prefixed message; the transport may wrap it, so the
 *  EARLIEST `<code>:` in the message is the one the hub wrote. */
export function subtitleErrorCode(error: unknown): SubtitleErrorCode {
  const message = error instanceof Error ? error.message : String(error)
  const found = CODES.map((code) => ({ code, at: message.indexOf(`${code}:`) }))
    .filter((hit) => hit.at >= 0)
    .sort((a, b) => a.at - b.at)
  return found[0]?.code ?? 'unknown'
}

/** What the person can do about it: `settings` opens the Media settings (administrators), `retry` asks again. */
export type SubtitleErrorAction = 'settings' | 'retry' | 'none'

export interface SubtitleErrorView {
  readonly messageKey: string
  readonly action: SubtitleErrorAction
}

/** Every typed code has its own message; an action only where one exists. */
export function describeSubtitleError(
  code: SubtitleErrorCode,
  isAdmin: boolean,
): SubtitleErrorView {
  switch (code) {
    // The key travels with the build: no setting changes this.
    case 'not-configured':
      return { messageKey: 'media.player.onlineErr.notConfigured', action: 'none' }
    case 'rejected':
      return {
        messageKey: 'media.player.onlineErr.rejected',
        action: isAdmin ? 'settings' : 'none',
      }
    case 'quota-exhausted':
      return {
        messageKey: 'media.player.onlineErr.quotaExhausted',
        action: 'none',
      }
    case 'rate-limited':
      return {
        messageKey: 'media.player.onlineErr.rateLimited',
        action: 'retry',
      }
    case 'not-found':
      return { messageKey: 'media.player.onlineErr.notFound', action: 'none' }
    case 'save-failed':
      return {
        messageKey: 'media.player.onlineErr.saveFailed',
        action: 'retry',
      }
    case 'upstream':
    case 'unknown':
      return { messageKey: 'media.player.onlineErr.upstream', action: 'retry' }
  }
}

/** "H:MM" of the next reset in the app's language. */
export function formatResetTime(resetAt: number, locale: string): string {
  return new Date(resetAt).toLocaleTimeString(locale, {
    hour: '2-digit',
    minute: '2-digit',
  })
}
