/**
 * home-words — how a result of the home is said: the words of the hub's closed lists in the person's language, and its
 * figures as their language writes them. Pure. A word this build does not know is shown as the hub wrote it.
 */
import type { HomeCell, HomeReading } from '@dominevo/types'
import type { CardState } from './chat-model.js'
import en from '../../i18n/en.json'
import type {
  ChangeResult,
  ChangeTarget,
  Column,
  DeviceRow,
  Figure,
  HomeChange,
  HomeLook,
  HomeResult,
  Unread,
} from './home-looks.js'
import type { TableBlock } from './markup/blocks.js'
import type { ChatText } from './use-chat-text.js'

const KNOWN = new Set(Object.keys(en))

/** The sentence for a word of a list, or the word itself without its dashes. */
function said(text: ChatText, list: string, word: string, form = ''): string {
  const key = `chat.${list}.${word}`
  if (form !== '' && KNOWN.has(key + form)) return text(key + form)
  return KNOWN.has(key) ? text(key) : word.replace(/[-_]/g, ' ')
}

const FUNCTION_ICONS: Readonly<Record<string, string>> = {
  home_devices: 'lightbulb',
  home_active: 'lightbulb',
  home_batteries: 'battery-low',
  home_events: 'cctv',
  home_camera: 'cctv',
  home_weather: 'cloud-rain',
  home_calendar: 'calendar',
  home_energy: 'zap',
  home_switch: 'lightbulb',
  home_cover: 'blinds',
  home_temperature: 'thermometer',
  home_run: 'play',
}
const KIND_ICONS: Readonly<Record<string, string>> = {
  light: 'lightbulb',
  switch: 'toggle-left',
  door_or_window: 'door-open',
  cover: 'blinds',
  lock: 'lock',
  climate: 'thermometer',
  fan: 'fan',
  media: 'tv',
  appliance: 'washing-machine',
  alarm: 'shield',
  sensor: 'activity',
  camera: 'cctv',
}
export const functionIcon = (name: string): string => FUNCTION_ICONS[name] ?? 'house'
export const kindIcon = (kind: string): string => KIND_ICONS[kind] ?? 'box'

const nameOr = (list: string, name: string): string =>
  KNOWN.has(`chat.${list}.${name}`) ? `chat.${list}.${name}` : `chat.${list}.other`

export const functionName = (text: ChatText, name: string): string => text(nameOr('fn', name))
export const lookingAt = (text: ChatText, name: string): string => text(nameOr('looking', name))

/** "Telecamere: Giardino". */
export function lookName(text: ChatText, look: HomeLook): string {
  const name = functionName(text, look.function)
  const place = look.about?.place ?? null
  return place === null ? name : `${name}: ${place}`
}

/** What was looked at, each name once. */
export function lookedAt(text: ChatText, looks: readonly HomeLook[]): string {
  return [...new Set(looks.map((look) => functionName(text, look.function)))].join(', ')
}

const TODAY = new Set(['home_events', 'home_energy'])

/** "Giardino, oggi · 4 eventi"; empty when there is nothing to add to the name. */
export function lookDetail(text: ChatText, look: HomeLook): string {
  if (look.state === 'refused') return text('chat.looked.noPermission')
  if (look.state === 'failed') return text('chat.looked.notRead')
  const place = look.about?.place ?? null
  const home = look.function === 'home_weather' ? text('chat.looked.home') : null
  const where = [place ?? home, TODAY.has(look.function) ? text('chat.looked.today') : null]
  const count = look.about?.count ?? null
  const counted = `chat.looked.count.${look.function}`
  const many = count === null || !KNOWN.has(`${counted}_other`) ? null : text(counted, { count })
  const all = many !== null && look.about?.atLeast === true ? atLeast(text, many) : many
  const parts = [where.filter((part) => part !== null).join(', '), all ?? '']
  return parts.filter((part) => part !== '').join(' · ')
}

const atLeast = (text: ChatText, what: string): string => text('chat.looked.atLeast', { what })

function figure(value: number, locale: string): string {
  return value.toLocaleString(locale, { maximumFractionDigits: 1, useGrouping: 'always' })
}

/** A sign stands against its figure, a unit after a space: "60%", "5°", "9,4 kWh". */
export function withUnit(value: number, unit: string | null, locale: string): string {
  const shown = figure(value, locale)
  if (unit === null || unit === '') return shown
  if (unit.startsWith('°')) return `${shown}°`
  return unit === '%' ? `${shown}%` : `${shown} ${unit}`
}

/** The kinds that are feminine in the languages that say so. */
const FEMININE = new Set(['light', 'door_or_window', 'cover', 'lock', 'camera'])

/** "Accesa · 60% · Cucina". */
export function deviceDetail(
  text: ChatText,
  row: DeviceRow | ChangeTarget,
  locale: string,
): string {
  const form = row.kind !== null && FEMININE.has(row.kind) ? '.f' : ''
  const state = row.state === null ? null : said(text, 'state', row.state, form)
  return [state, reading(row.reading, locale), row.room].filter((part) => part !== null).join(' · ')
}
const reading = (value: HomeReading | null, locale: string): string | null =>
  value === null ? null : withUnit(value.value, value.unit, locale)

export interface ShownFigure {
  readonly label: string
  /** `null`: not reported. Never a zero. */
  readonly value: string | null
  readonly unit?: string
  /** A word, not a figure: it needs the whole width. */
  readonly wide: boolean
}

export interface ShownFigures {
  /** The weather in words, above the figures. */
  readonly line: string | null
  readonly figures: readonly ShownFigure[]
}

/** The figures as they are drawn: the sky is a sentence, and the chance of rain stands with how much of it. */
export function shownFigures(
  text: ChatText,
  values: readonly Figure[],
  locale: string,
): ShownFigures {
  const of = (label: string): Figure | undefined => values.find((value) => value.label === label)
  const sky = of('condition')
  const line =
    sky !== undefined && typeof sky.value === 'string' ? said(text, 'sky', sky.value) : null
  const chance = of('rain_chance')
  const joined = chance !== undefined && of('rain') !== undefined
  const figures = values.flatMap((value) => {
    if ((value.label === 'condition' && line !== null) || (joined && value === chance)) return []
    const shown = shownFigure(text, value, locale)
    if (value.label !== 'rain' || typeof chance?.value !== 'number') return [shown]
    const amount =
      shown.value === null ? {} : { unit: `· ${shown.value} ${shown.unit ?? ''}`.trim() }
    return [
      {
        label: shown.label,
        value: withUnit(chance.value, chance.unit, locale),
        wide: false,
        ...amount,
      },
    ]
  })
  return { line, figures }
}

export function shownFigure(
  text: ChatText,
  { label, value, unit }: Figure,
  locale: string,
): ShownFigure {
  const name = said(text, 'label', label)
  if (typeof value !== 'number')
    return {
      label: name,
      value: value !== null && label === 'condition' ? said(text, 'sky', value) : value,
      wide: value !== null,
    }
  const sign = unit?.startsWith('°') === true
  return {
    label: name,
    value: sign ? withUnit(value, unit, locale) : figure(value, locale),
    ...(sign || unit === null ? {} : { unit }),
    wide: false,
  }
}

const DATE = /^(\d{4})-(\d\d)-(\d\d)$/
const DATE_TIME = /^(\d{4})-(\d\d)-(\d\d) (\d\d:\d\d)$/

/** "09:10" as it is; of another day "26 dic, 09:10". */
function moment(since: string, locale: string): string {
  const parts = DATE_TIME.exec(since)
  if (parts === null) return since
  const day = new Date(Number(parts[1]), Number(parts[2]) - 1, Number(parts[3]))
  return `${day.toLocaleDateString(locale, { day: 'numeric', month: 'short' })}, ${parts[4]}`
}

/** When a picture was taken: "21:14", or "26 dic, 09:10" of another day. */
export function takenTime(atMs: number, nowMs: number, locale: string): string {
  const at = new Date(atMs)
  const time = at.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })
  if (at.toDateString() === new Date(nowMs).toDateString()) return time
  return `${at.toLocaleDateString(locale, { day: 'numeric', month: 'short' })}, ${time}`
}
/** The same, as the hub wrote it in its answer. */
export const takenText = (takenAt: string, locale: string): string => moment(takenAt, locale)

/** Why there is no picture. */
export const noPictureWords = (text: ChatText, why: string | null): string =>
  text(
    why !== null && KNOWN.has(`chat.camera.none.${why}`)
      ? `chat.camera.none.${why}`
      : 'chat.camera.none.no_picture',
  )

/** That a picture is not of now, and why. */
export const keptPictureWords = (text: ChatText, why: string | null): string =>
  text(
    why !== null && KNOWN.has(`chat.camera.kept.${why}`)
      ? `chat.camera.kept.${why}`
      : 'chat.camera.kept',
  )

/** Named in one line; the rest is counted. */
const UNREAD_NAMED = 3

/** "Porta ingresso: non raggiungibile, ultimo contatto 09:10 · altri 2 non letti". */
export function unreadLine(text: ChatText, { count, items }: Unread, locale: string): string {
  const named = items.slice(0, UNREAD_NAMED).map(({ name, reason, since }) => {
    const why =
      since === null
        ? said(text, 'unread', reason)
        : text(
            KNOWN.has(`chat.unread.${reason}.since`)
              ? `chat.unread.${reason}.since`
              : 'chat.unread.no_answer',
            {
              since: moment(since, locale),
            },
          )
    return `${name ?? text('chat.unread.unnamed')}: ${why}`
  })
  const left = count - named.length
  return [...named, ...(left > 0 ? [text('chat.unread.more', { count: left })] : [])].join(' · ')
}
/** The columns whose cells may be words of the hub's own lists. */
const WORDS = new Set(['what', 'item', 'level'])
/** What a camera saw is never a name: a class without a word of its own is still said. */
const OTHER_THING = 'chat.cell.other'

function cellText(text: ChatText, cell: HomeCell, column: Column, locale: string): string {
  if (cell === null) return '—'
  if (typeof cell === 'number') return withUnit(cell, column.unit, locale)
  const date = column.label === 'day' ? DATE.exec(cell) : null
  if (date !== null)
    return new Date(Number(date[1]), Number(date[2]) - 1, Number(date[3])).toLocaleDateString(
      locale,
      { weekday: 'long', day: 'numeric', month: 'long' },
    )
  if (WORDS.has(column.label) && KNOWN.has(`chat.cell.${cell}`)) return text(`chat.cell.${cell}`)
  return column.label === 'what' ? text(OTHER_THING) : cell
}

/**
 * A name of the home is a name: a table of an answer would read a link or bold letters in it. An opening bracket stays
 * as it is, since a stroke before it begins a formula; without its closing one it is nothing.
 */
const plain = (value: string): string =>
  value.replace(/\s+/g, ' ').replace(/[!-')-/:-@\\-`{-~]/g, '\\$&')

/** A table of the home, for the box that draws the tables of an answer. */
export function homeTable(
  text: ChatText,
  { columns, rows }: Extract<HomeResult, { type: 'table' }>,
  locale: string,
): TableBlock {
  return {
    kind: 'table',
    head: columns.map((column) => plain(said(text, 'label', column.label))),
    align: columns.map((_column, index) =>
      rows.length > 0 && rows.every((row) => row[index] === null || typeof row[index] === 'number')
        ? 'right'
        : 'left',
    ),
    rows: rows.map((row) =>
      columns.map((column, index) => plain(cellText(text, row[index] ?? null, column, locale))),
    ),
    open: false,
  }
}

const WAYS_SAID = new Set(['not_allowed', 'by_hand', 'offline'])

/** "Cancello: non hai il permesso"; `null` = the answer says it, no line of its own. */
export function notProposed(text: ChatText, { proposal, function: name }: HomeLook): string | null {
  if (proposal?.kind !== 'none' || !WAYS_SAID.has(proposal.reason)) return null
  const what = proposal.about ?? functionName(text, name)
  return text(`chat.change.none.${proposal.reason}`, { what })
}

/** What a card asks about: the one thing by its name, more of them by how many. */
function changedThings(text: ChatText, targets: readonly ChangeTarget[]): string {
  const [first] = targets
  if (first !== undefined && targets.length === 1) return first.name
  const kinds = new Set(targets.map(({ kind }) => kind))
  const same = kinds.size === 1 && (first?.kind === 'light' || first?.kind === 'cover')
  return text(`chat.change.many.${same ? first.kind : 'other'}`, { count: targets.length })
}

/** "Spegni Luce tavolo, Chiudi Tapparella e altre 2 cose". */
function doesWords(text: ChatText, { steps, more }: NonNullable<HomeChange['does']>): string {
  const said = steps.join(', ')
  if (more === 0) return said
  return steps.length === 0
    ? text('chat.change.does.unnamed', { count: more })
    : text('chat.change.does.more', { steps: said, count: more })
}

export interface CardWords {
  readonly icon: string
  readonly title: string
  /** Empty: the title alone. */
  readonly detail: string
}

/** The question of a card, made of what the hub sent and nothing a model wrote. */
export function cardWords(text: ChatText, change: HomeChange, locale: string): CardWords {
  const { action, targets, value, does } = change
  const [first] = targets
  const amount = reading(value, locale) ?? ''
  const things =
    first !== undefined && targets.length === 1
      ? deviceDetail(text, first, locale)
      : targets.map(({ name }) => name).join(', ')
  return {
    icon: action === 'run' ? 'play' : kindIcon(first?.kind ?? ''),
    title: text(`chat.change.ask.${action}`, {
      what: changedThings(text, targets),
      value: amount,
    }),
    detail: does === null ? things : doesWords(text, does),
  }
}

export type CardTone = 'good' | 'quiet' | 'bad'
export interface CardEnding {
  readonly tone: CardTone
  readonly icon: string
  readonly words: string
}

/** "Fatto · 21:14". */
function timeOf(atMs: number | null, locale: string): string {
  if (atMs === null) return ''
  const time = new Date(atMs).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })
  return ` · ${time}`
}

function failedWords(text: ChatText, { failed }: ChangeResult): string {
  const reasons = [...new Set(failed.map(({ reason }) => reason))]
  const [reason] = reasons
  return said(text, 'change.why', reasons.length === 1 && reason !== undefined ? reason : 'failed')
}

/** How a card ended. Only the hub's word makes it "done". */
export function cardEnding(
  text: ChatText,
  { result, maybe }: Omit<Extract<CardState, { kind: 'ended' }>, 'kind'>,
  locale: string,
): CardEnding {
  const { end, failed } = result
  switch (end) {
    case 'done':
      return {
        tone: 'good',
        icon: 'circle-check',
        words: `${text('chat.change.end.done')}${timeOf(result.atMs, locale)}`,
      }
    case 'declined':
      return { tone: 'quiet', icon: 'circle-x', words: text('chat.change.end.declined') }
    case 'gone':
      return maybe
        ? { tone: 'bad', icon: 'triangle-alert', words: text('chat.change.end.unknown') }
        : { tone: 'quiet', icon: 'clock', words: text('chat.change.end.expired') }
    case 'partly':
      return {
        tone: 'bad',
        icon: 'triangle-alert',
        words: text('chat.change.end.partly', {
          names: failed.map(({ name }) => name).join(', '),
        }),
      }
    case 'refused':
      return { tone: 'bad', icon: 'triangle-alert', words: text('chat.change.end.refused') }
    case 'failed':
      return {
        tone: 'bad',
        icon: 'triangle-alert',
        words: text('chat.change.end.failed', { why: failedWords(text, result) }),
      }
  }
}
