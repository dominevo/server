/**
 * media-files — the pure part of "File and folder", the bin and its history: how a file, an entry and
 * an operation read, which sentence a refusal gets, and what the confirmation may offer.
 */
import type {
  MediaBinList,
  MediaBinPreview,
  MediaFileHistory,
  MediaFileOutcome,
  MediaTitleFile,
} from '@dominevo/types'
import type { Translate } from './i18n/index.js'

export type BinEntry = MediaBinList['entries'][number]
export type HistoryRow = MediaFileHistory[number]

const TERA = 1_000_000_000_000
const GIGA = 1_000_000_000
const MEGA = 1_000_000

export function formatBytes(bytes: number, locale: string): string {
  const [unit, divisor] = bytes >= TERA ? ['TB', TERA] : bytes >= GIGA ? ['GB', GIGA] : ['MB', MEGA]
  const value = (bytes / Number(divisor)).toLocaleString(locale, { maximumFractionDigits: 1 })
  return `${value} ${unit}`
}

const CODECS: Readonly<Record<string, string>> = { h264: 'H.264', hevc: 'HEVC', av1: 'AV1' }

/** `1080p · H.264 · MKV`, with what the scan read; `null` when it read nothing. */
export function formatOf(
  file: Pick<MediaTitleFile, 'quality' | 'codec' | 'container'>,
): string | null {
  const parts = [
    file.quality,
    file.codec === null ? null : (CODECS[file.codec] ?? file.codec.toUpperCase()),
    file.container?.toUpperCase() ?? null,
  ].filter((part) => part !== null && part !== '')
  return parts.length === 0 ? null : parts.join(' · ')
}

/** `E3`, or `E1–E2` for a file that holds two; empty when the hub names no episode. */
export function episodeNumbersLabel(numbers: readonly number[]): string {
  const [first] = numbers
  if (first === undefined) return ''
  const last = numbers.at(-1) ?? first
  return last === first ? `E${first}` : `E${first}–E${last}`
}

export type EpisodeTitles = ReadonlyMap<number, string>

/** The name of one row: the episode and its title when known, else the file's own name. */
export function fileLabel(file: MediaTitleFile, titles: EpisodeTitles): string {
  const code = episodeNumbersLabel(file.episodeNumbers)
  if (code === '') return file.name
  const [first] = file.episodeNumbers
  const title = first === undefined ? undefined : titles.get(first)
  return title === undefined || title === '' ? code : `${code} · ${title}`
}

const rankOf = (file: MediaTitleFile): number => Number.parseInt(file.quality ?? '0', 10) || 0

/** Among the files of one episode (or one film), every one but the best picture is a "copy". */
export function lesserCopies(files: readonly MediaTitleFile[]): ReadonlySet<string> {
  const best = [...files].sort((a, b) => rankOf(b) - rankOf(a) || b.bytes - a.bytes)
  const held = new Set<string>()
  const copies = new Set<string>()
  for (const file of best) {
    if (!file.duplicate) continue
    const keys =
      file.episodeNumbers.length === 0
        ? ['film']
        : file.episodeNumbers.map((episode) => `${file.seasonNumber}:${episode}`)
    if (keys.every((key) => held.has(key))) copies.add(file.id)
    for (const key of keys) held.add(key)
  }
  return copies
}

/** How many episodes of these files are held more than once. */
export function duplicatedEpisodes(files: readonly MediaTitleFile[]): number {
  const count = new Map<string, number>()
  for (const file of files) {
    for (const episode of file.episodeNumbers) {
      const key = `${file.seasonNumber}:${episode}`
      count.set(key, (count.get(key) ?? 0) + 1)
    }
  }
  return [...count.values()].filter((held) => held > 1).length
}

export function chosenBytes(files: readonly MediaTitleFile[], chosen: ReadonlySet<string>): number {
  return files.reduce((sum, file) => (chosen.has(file.id) ? sum + file.bytes : sum), 0)
}

export function toggled(chosen: ReadonlySet<string>, id: string): ReadonlySet<string> {
  const next = new Set(chosen)
  if (!next.delete(id)) next.add(id)
  return next
}

const ERROR_CODES = [
  'forbidden',
  'unknown-item',
  'not-a-film-or-series',
  'unknown-entry',
  'stop-fetching-unavailable',
] as const

/** The sentence for a call the hub refused or did not answer. */
export function errorKey(error: unknown): string {
  const message = error instanceof Error ? error.message : ''
  const code = ERROR_CODES.find((known) => message.includes(`${known}:`) || message === known)
  return `media.files.error.${code ?? 'unknown'}`
}

/** The sentence of a failed READ: nothing was asked to change, so it never doubts an operation. */
export function readErrorKey(error: unknown): string {
  const key = errorKey(error)
  return key === 'media.files.error.unknown' ? 'media.files.error.read' : key
}

export const refusalKey = (refusal: NonNullable<MediaFileOutcome['refusal']>): string =>
  `media.files.refusal.${refusal}`

/** One line per file that stayed, with its own sentence. */
export function stayedLines(results: readonly MediaFileOutcome[], t: Translate): readonly string[] {
  return results.flatMap((result) =>
    result.refusal === null ? [] : [`${result.name}: ${t(refusalKey(result.refusal))}`],
  )
}

/** `S2 E1-E6`: three or more episodes in a row are said as a range. */
export function episodeList(episodes: MediaBinPreview['refetchedEpisodes'], max = 6): string {
  const sorted = [...episodes].sort(
    (a, b) => a.seasonNumber - b.seasonNumber || a.episodeNumber - b.episodeNumber,
  )
  const runs: { readonly season: number; readonly from: number; readonly to: number }[] = []
  for (const { seasonNumber, episodeNumber } of sorted) {
    const last = runs.at(-1)
    if (last !== undefined && last.season === seasonNumber && episodeNumber <= last.to + 1) {
      runs[runs.length - 1] = { ...last, to: episodeNumber }
    } else runs.push({ season: seasonNumber, from: episodeNumber, to: episodeNumber })
  }
  const codes = runs.flatMap(({ season, from, to }) => {
    if (to - from >= 2) return [`S${season} E${from}-E${to}`]
    const one = `S${season} E${from}`
    return from === to ? [one] : [one, `S${season} E${to}`]
  })
  return codes.length <= max ? codes.join(', ') : `${codes.slice(0, max).join(', ')}…`
}

/** What of a preview will move: busy files stay where they are and count for nothing. */
export function movable(preview: MediaBinPreview): {
  readonly count: number
  readonly bytes: number
} {
  const free = preview.files.filter((file) => file.state === 'free')
  return {
    count: free.length,
    bytes: free.reduce(
      (sum, file) => file.extras.reduce((held, extra) => held + extra.bytes, sum + file.bytes),
      0,
    ),
  }
}

export interface FollowView {
  /** The switch "do not download them again", with the line under it. */
  readonly toggle: string | null
  /** What stays followed and what would come back, when it is not (or cannot be) switched off. */
  readonly stays: readonly string[]
}

/** What the confirmation says of a followed title; `stop` is the switch's position. */
export function followView(preview: MediaBinPreview, stop: boolean, t: Translate): FollowView {
  if (!preview.followed) return { toggle: null, stays: [] }
  const film = preview.files.every((file) => file.seasonNumber === null)
  const episodes = episodeList(preview.refetchedEpisodes)
  const back = [
    ...(preview.refetchedEpisodes.length > 0
      ? [t('media.files.confirm.refetchSeries', { episodes })]
      : []),
    ...(preview.refetchedMovie ? [t('media.files.confirm.refetchMovie')] : []),
  ]
  const stays = [
    t(film ? 'media.files.confirm.followedMovie' : 'media.files.confirm.followedSeries'),
    ...back,
  ]
  if (preview.stopFetching !== 'possible') {
    return { toggle: null, stays: preview.stopFetching === 'not-needed' ? [stays[0] ?? ''] : stays }
  }
  const line = film
    ? t('media.files.confirm.stopMovie')
    : preview.refetchedEpisodes.length > 0
      ? t('media.files.confirm.stopSeries', { episodes })
      : t('media.files.confirm.stopSeriesNone')
  return { toggle: line, stays: stop ? [] : stays }
}

export function daysLeftText(daysLeft: number | null, t: Translate): string {
  if (daysLeft === null) return t('media.files.bin.undated')
  return daysLeft === 0
    ? t('media.files.bin.today')
    : t('media.files.bin.left', { count: daysLeft })
}

const KEEP_CHOICES = [7, 14, 30, 60, 90, 180, 365] as const

/** The offered numbers of days, with the one the hub holds when it is none of them. */
export function keepChoices(current: number): readonly number[] {
  return [...new Set<number>([...KEEP_CHOICES, current])].sort((a, b) => a - b)
}

const startOfDay = (ms: number): number => new Date(ms).setHours(0, 0, 0, 0)
const DAY_MS = 86_400_000

export interface HistoryDay {
  readonly title: string
  readonly rows: readonly HistoryRow[]
}

export function historyDays(
  rows: readonly HistoryRow[],
  now: number,
  locale: string,
  t: Translate,
): readonly HistoryDay[] {
  const days = new Map<number, HistoryRow[]>()
  for (const row of rows) {
    const day = startOfDay(row.at)
    days.set(day, [...(days.get(day) ?? []), row])
  }
  const today = startOfDay(now)
  return [...days].map(([day, held]) => ({
    title:
      day === today
        ? t('media.files.historyPage.today')
        : day === startOfDay(today - DAY_MS / 2)
          ? t('media.files.historyPage.yesterday')
          : new Date(day).toLocaleDateString(locale, { day: 'numeric', month: 'long' }),
    rows: held,
  }))
}

export function historyWho(row: HistoryRow, locale: string, t: Translate): string {
  const who =
    row.userName ??
    t(
      row.operation === 'expire'
        ? 'media.files.historyPage.system'
        : 'media.files.historyPage.unknownUser',
    )
  const time = new Date(row.at).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })
  const kept = row.kept > 0 ? [t('media.files.historyPage.kept', { count: row.kept })] : []
  return [who, time, ...kept].join(' · ')
}
