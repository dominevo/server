/**
 * What a "ready to watch" notification says and draws (planning#1597), with no I/O.
 *
 * A fact the library does not hold leaves its place out: no placeholder, no zero. Every episode that
 * is named, in the text or in the drawing, is in the subject, and the range is computed from those
 * alone; the others are only a number.
 */
import {
  DRAWN_WIDTH,
  drawnTextLines,
  drawnTextWidth,
  type Locale,
  NOTIFICATION_RAISE_MAX_SUBJECT_IDS,
  type NotificationContentDraft,
  type NotificationContentNode,
  notificationDrawingFits,
  type NotificationRaiseInput,
  type NotificationRaiseSubject,
  SUPPORTED_LOCALES,
  tallestPage,
} from '@dominevo/types'
import { genresIn, resolveItemText } from '../item-text.js'
import type { ItemRow } from '../rows.js'
import { notifyCountText, notifyText } from './texts.js'

/** One id of the subject is the series itself. */
export const NAMED_EPISODES_MAX = NOTIFICATION_RAISE_MAX_SUBJECT_IDS - 1
const TITLE_MAX = 200
const BODY_MAX = 3_900
const PLOT_MAX = 600
const GENRES_MAX = 2
/** What a drawn text shows at most, and what surely fits there on a phone. */
const DRAWN_LINES = 4
const DRAWN_LINES_CHARS = 120
const ROWS_PER_PAGE = 6
/** The collection of the drawing: the content schema takes `<record>.<list>` only. */
const EPISODES = 'title.items'

export interface ReadyEpisode {
  readonly row: ItemRow
  readonly season: number
  readonly episode: number
  readonly minutes: number | null
}

export interface ReadyMovieTitle {
  readonly kind: 'movie'
  readonly row: ItemRow
  readonly minutes: number | null
}

export interface ReadySeriesTitle {
  readonly kind: 'series'
  readonly row: ItemRow
  /** At least one. */
  readonly episodes: readonly ReadyEpisode[]
}

export type ReadyTitle = ReadyMovieTitle | ReadySeriesTitle

export interface ReadyMessage
  extends Required<Pick<NotificationRaiseInput, 'title' | 'body' | 'translations' | 'open'>> {
  readonly content: NotificationContentDraft
  /** Every line of the body is drawn, and the phone shows all of it. */
  readonly bodyRepeatsContent: boolean
  readonly subject: NotificationRaiseSubject
}

function cut(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`
}

export function runtimeText(locale: Locale, minutes: number | null): string {
  if (minutes === null || minutes < 1) return ''
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  if (h === 0) return notifyText(locale, 'runtime.m', { m })
  return m === 0
    ? notifyText(locale, 'runtime.h', { h })
    : notifyText(locale, 'runtime.hm', { h, m })
}

/** `4–6, 8`: a gap is shown, a range never claims a number that did not arrive. */
export function runsOf(numbers: readonly number[]): string {
  const runs: { first: number; last: number }[] = []
  for (const n of [...new Set(numbers)].toSorted((a, b) => a - b)) {
    const run = runs.at(-1)
    if (run !== undefined && run.last === n - 1) runs[runs.length - 1] = { ...run, last: n }
    else runs.push({ first: n, last: n })
  }
  return runs
    .map(({ first, last }) => (first === last ? String(first) : `${String(first)}–${String(last)}`))
    .join(', ')
}

function joined(parts: readonly string[]): string {
  return parts.filter((part) => part !== '').join(' · ')
}

/** The episodes that are named, in watching order. */
function namedOf(title: ReadySeriesTitle): readonly ReadyEpisode[] {
  return title.episodes
    .toSorted((a, b) => a.season - b.season || a.episode - b.episode)
    .slice(0, NAMED_EPISODES_MAX)
}

function rangeText(locale: Locale, named: readonly ReadyEpisode[]): string {
  const seasons = [...new Set(named.map((e) => e.season))]
  const [only] = seasons
  if (seasons.length > 1 || only === undefined) {
    return notifyText(locale, 'seasons', { seasons: runsOf(seasons) })
  }
  const season =
    only === 0 ? notifyText(locale, 'specials') : notifyText(locale, 'season', { season: only })
  const numbers = [...new Set(named.map((e) => e.episode))]
  return joined([
    season,
    notifyCountText(locale, 'episodes', numbers.length, { episodes: runsOf(numbers) }),
  ])
}

interface EpisodeLine {
  readonly name: string
  readonly runtime: string
}

function episodeLines(
  locale: Locale,
  language: string,
  named: readonly ReadyEpisode[],
): readonly EpisodeLine[] {
  const oneSeason = new Set(named.map((e) => e.season)).size === 1
  return named.map(({ row, season, episode, minutes }) => {
    const number = oneSeason
      ? String(episode)
      : `${String(season)}x${String(episode).padStart(2, '0')}`
    return {
      name: joined([number, cut(resolveItemText(row, locale, language).title.trim(), TITLE_MAX)]),
      runtime: runtimeText(locale, minutes),
    }
  })
}

interface Words {
  readonly title: string
  /** That it is ready, and its facts: the first line of the body, and drawn under the title. */
  readonly head: string
  readonly plot: string
  readonly episodes: readonly EpisodeLine[]
  /** How many more arrived than are named; `''` when none. */
  readonly more: string
  readonly body: string
}

/** Whole lines only: a cut in the middle of the list drops names, never half of one. */
function linesWithin(lines: readonly string[], max: number): string {
  let text = ''
  for (const line of lines.filter((l) => l !== '')) {
    const next = text === '' ? line : `${text}\n${line}`
    if (next.length > max) break
    text = next
  }
  return text
}

function wordsOf(title: ReadyTitle, locale: Locale, language: string): Words {
  const text = resolveItemText(title.row, locale, language)
  const name = cut(text.title, TITLE_MAX)
  if (title.kind === 'movie') {
    const { row, minutes } = title
    const genres = genresIn(row.details?.genres ?? {}, locale, language).slice(0, GENRES_MAX)
    const facts = joined([
      row.year === null || row.year < 1 ? '' : String(row.year),
      runtimeText(locale, minutes),
      genres.join(', '),
    ])
    const plot = cut((text.overview ?? '').trim(), PLOT_MAX)
    const head = joined([notifyText(locale, 'ready'), facts])
    return {
      title: name,
      head,
      plot,
      episodes: [],
      more: '',
      body: linesWithin([head, plot], BODY_MAX),
    }
  }
  const named = namedOf(title)
  const facts = rangeText(locale, named)
  const episodes = episodeLines(locale, language, named)
  const total = title.episodes.length
  const more =
    total > named.length ? notifyText(locale, 'more', { count: total - named.length }) : ''
  const head = joined([notifyCountText(locale, 'newEpisodes', total), facts])
  const body = linesWithin(
    [head, ...episodes.map((e) => joined([e.name, e.runtime])), more],
    BODY_MAX,
  )
  return { title: name, head, plot: '', episodes, more, body }
}

function episodeList(): NotificationContentNode {
  return {
    kind: 'list',
    of: EPISODES,
    axis: 'column',
    space: 'm',
    limit: ROWS_PER_PAGE,
    divided: true,
    paged: true,
    item: {
      kind: 'row',
      space: 'm',
      align: 'center',
      children: [
        { kind: 'text', bind: '$.name', size: 'm', grow: true, lines: DRAWN_LINES },
        { kind: 'text', bind: '$.runtime', size: 's', ink: 'muted' },
      ],
    },
    overflow: { kind: 'text', bind: '$.moreText', size: 's', ink: 'muted' },
  }
}

/**
 * The plot in pieces a drawn text shows whole, broken after a sentence where there is one: the
 * opened notification leaves out a body its drawing repeats, so nothing of it may be cut here.
 */
function plotPieces(plot: string): readonly string[] {
  const pieces: string[] = []
  let rest = plot.replace(/\s+/g, ' ').trim()
  while (rest.length > DRAWN_LINES_CHARS) {
    const room = rest.slice(0, DRAWN_LINES_CHARS)
    const sentence = Math.max(...['. ', '! ', '? '].map((end) => room.lastIndexOf(end) + 1))
    const at = sentence > 0 ? sentence : Math.max(room.lastIndexOf(' '), 0) || DRAWN_LINES_CHARS
    pieces.push(rest.slice(0, at).trim())
    rest = rest.slice(at).trim()
  }
  return rest === '' ? pieces : [...pieces, rest]
}

/** The height of a line of each size, and the gaps, as the phone draws them. */
const LINE_POINTS = { s: 15, m: 17, l: 21 } as const
const GAP_POINTS = 8
const DIVIDER_POINTS = 1

/** Whether the phone shows every word of the drawing: else the body has to stay under the title. */
function isDrawnWhole(words: Words): boolean {
  const pieces = plotPieces(words.plot)
  const texts = [
    { text: words.title, size: 'l' as const },
    { text: words.head, size: 'm' as const },
    ...pieces.map((text) => ({ text, size: 's' as const })),
    ...(words.more === '' ? [] : [{ text: words.more, size: 's' as const }]),
  ]
  const beside = (width: number, runtime: string): number =>
    width - GAP_POINTS - drawnTextWidth(runtime, 's')
  const rows = words.episodes.map(
    ({ name, runtime }) =>
      drawnTextLines(name, 'm', beside(DRAWN_WIDTH.usual, runtime)) * LINE_POINTS.m +
      GAP_POINTS +
      DIVIDER_POINTS,
  )
  const points =
    texts.reduce(
      (sum, { text, size }) =>
        sum + drawnTextLines(text, size, DRAWN_WIDTH.usual) * LINE_POINTS[size] + GAP_POINTS,
      0,
    ) + tallestPage(rows, ROWS_PER_PAGE)
  return (
    texts.every(({ text, size }) => drawnTextLines(text, size, DRAWN_WIDTH.large) <= DRAWN_LINES) &&
    words.episodes.every(
      ({ name, runtime }) =>
        drawnTextLines(name, 'm', beside(DRAWN_WIDTH.large, runtime)) <= DRAWN_LINES,
    ) &&
    notificationDrawingFits([{ points, paged: rows.length > ROWS_PER_PAGE }])
  )
}

function contentOf(words: Words): NotificationContentDraft {
  const plot = plotPieces(words.plot).map((piece, at) => ({ bind: `plot${at + 1}`, piece }))
  const line = (bind: string, look: { size: 's' | 'm' | 'l'; lines?: number; muted?: boolean }) =>
    ({
      kind: 'text',
      bind: `title.${bind}`,
      size: look.size,
      ...(look.lines !== undefined ? { lines: look.lines } : {}),
      ...(look.muted === true ? { ink: 'muted' as const } : {}),
      ...(look.size === 'l' ? { weight: 'semibold' as const } : {}),
    }) satisfies NotificationContentNode
  const text = (v: string) => ({ t: 'text' as const, v })
  return {
    tree: {
      kind: 'column',
      space: 'm',
      pad: 'l',
      children: [
        line('name', { size: 'l', lines: DRAWN_LINES }),
        line('head', { size: 'm', lines: DRAWN_LINES }),
        ...plot.map(({ bind }) => line(bind, { size: 's', lines: DRAWN_LINES, muted: true })),
        ...(words.episodes.length === 0 ? [] : [episodeList()]),
        ...(words.more === '' ? [] : [line('more', { size: 's', muted: true })]),
      ],
    },
    data: {
      records: {
        title: {
          name: text(words.title),
          head: text(words.head),
          ...Object.fromEntries(plot.map(({ bind, piece }) => [bind, text(piece)])),
          ...(words.more === '' ? {} : { more: text(words.more) }),
        },
      },
      collections:
        words.episodes.length === 0
          ? {}
          : {
              [EPISODES]: words.episodes.map((e) => ({
                name: text(e.name),
                runtime: text(e.runtime),
              })),
            },
    },
  }
}

/** The message in the hub's language, and its title and text in every other the hub speaks. */
export function readyMessage(title: ReadyTitle, language: Locale): ReadyMessage {
  const words = wordsOf(title, language, language)
  return {
    title: words.title,
    body: words.body,
    translations: Object.fromEntries(
      SUPPORTED_LOCALES.map((locale) => {
        const { title: name, body } = wordsOf(title, locale, language)
        return [locale, { title: name, body }]
      }),
    ),
    open: { app: 'media', target: `item:${title.row.id}` },
    content: contentOf(words),
    bodyRepeatsContent: isDrawnWhole(words),
    subject: {
      ids:
        title.kind === 'movie'
          ? [title.row.id]
          : [title.row.id, ...namedOf(title).map((e) => e.row.id)],
    },
  }
}
