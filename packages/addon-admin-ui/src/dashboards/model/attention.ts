/**
 * What needs a hand, as a tile draws it (planning#1667): low batteries, consumables, devices
 * offline, one family or all of them. The hub judges and orders; here it is only fitted to a size.
 * A family that was not read is a dash and "not read", never a zero and never "all fine". Pure.
 */
import type { DeviceAttention, DeviceAttentionFamilyId, DeviceAttentionRow } from '@dominevo/types'
import type { Say } from '../widgets/say'
import type { GridSize } from './layout'

/** In the order they are drawn. Spelled here: the list of the hub's schemas would bring them along. */
const FAMILIES: readonly DeviceAttentionFamilyId[] = ['batteries', 'consumables', 'offline']

export type AttentionShow = DeviceAttentionFamilyId | 'all'
export const ATTENTION_SHOWS: readonly AttentionShow[] = [...FAMILIES, 'all']

/** `failed.since`: when it was last read, where it ever was. */
export type AttentionRead =
  | { readonly status: 'pending' }
  | { readonly status: 'failed'; readonly since: number | null }
  | { readonly status: 'ok'; readonly answer: DeviceAttention }

export type AttentionTone = 'warning' | 'danger' | 'success' | 'neutral'

export interface AttentionRow {
  readonly key: string
  readonly deviceId: number
  readonly name: string
  readonly place: string | null
  /** The consumable the row is about, by its name. */
  readonly item: { readonly key: string; readonly name: string } | null
  readonly value: string
  readonly tone: AttentionTone
  /** `offered`: it can be marked as replaced; `sent`: it was, and the device has not said so yet. */
  readonly replace: 'offered' | 'sent' | null
}

export interface AttentionSection {
  readonly family: DeviceAttentionFamilyId
  readonly title: string
  /** A key of the icon catalogue. */
  readonly icon: string
  /** The number beside the title: a dash where nobody knows it. */
  readonly count: string
  readonly tone: AttentionTone
  /** Every row the hub sent, worst first. */
  readonly rows: readonly AttentionRow[]
  /** In the place of the rows: nothing wrong, or nothing known. `short`: where a small tile has no room for all of it. */
  readonly message: {
    readonly text: string
    readonly good: boolean
    readonly short?: string
  } | null
  /** Under the rows: what is missing from them. */
  readonly note: string | null
  /** The count is of what was read only: the words of the part that was not. */
  readonly partial?: string
}

export interface AttentionContext {
  readonly say: Say
  readonly now: number
  /** The hour and the minute of an instant, as the person reads them. */
  readonly clock: (at: number) => string
  /** The rows marked as replaced that the hub said yes to. */
  readonly sent?: ReadonlySet<string>
  /** The ones of them the device did not report in time: as they were, and said so. */
  readonly unconfirmed?: ReadonlySet<string>
}

const DASH = '–'
const ICONS: Readonly<Record<DeviceAttentionFamilyId, string>> = {
  batteries: 'battery',
  consumables: 'droplet',
  offline: 'wifi-off',
}
const TONES: Readonly<Record<DeviceAttentionFamilyId, AttentionTone>> = {
  batteries: 'warning',
  consumables: 'warning',
  offline: 'danger',
}
const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

export const attentionRowKey = (family: DeviceAttentionFamilyId, row: DeviceAttentionRow): string =>
  `${family}:${row.deviceId}:${row.item?.key ?? ''}`

/** What a widget was set to show; anything else is all of it. */
export function attentionShowOf(value: unknown): AttentionShow {
  return ATTENTION_SHOWS.find((show) => show === value) ?? 'all'
}

/** The thresholds a tile offers; any other whole percent set elsewhere is kept. */
export const BATTERY_CHOICES: readonly number[] = [10, 15, 20, 30, 50]

/** Whether a battery is among what it shows: only then a threshold means something. */
export const showsBatteries = (show: AttentionShow): boolean =>
  show === 'all' || show === 'batteries'

/** The threshold a tile was given; `undefined` = the one of the notifications. */
export function batteryPercentOf(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 100
    ? value
    : undefined
}

export const familiesOf = (show: AttentionShow): readonly DeviceAttentionFamilyId[] =>
  show === 'all' ? FAMILIES : [show]

/** How long ago, in the unit that says it shortest. */
export function sinceWords(
  since: number,
  { say, now }: Pick<AttentionContext, 'say' | 'now'>,
): string {
  const past = Math.max(0, now - since)
  if (past < HOUR) return say('dashboards.attention.minutes', { count: Math.floor(past / MINUTE) })
  if (past < 2 * DAY) return say('dashboards.attention.hours', { count: Math.floor(past / HOUR) })
  return say('dashboards.attention.days', { count: Math.floor(past / DAY) })
}

function valueOf(row: DeviceAttentionRow, context: AttentionContext): string {
  if (row.word === 'offline') {
    return row.since === null
      ? context.say('dashboards.attention.word.offline')
      : sinceWords(row.since, context)
  }
  if (row.level !== null && row.word === 'low') return `${row.level.value}${row.level.unit}`
  return context.say(`dashboards.attention.word.${row.word}`)
}

function rowOf(
  family: DeviceAttentionFamilyId,
  row: DeviceAttentionRow,
  context: AttentionContext,
): AttentionRow {
  const key = attentionRowKey(family, row)
  const sent = context.sent?.has(key) === true
  // Only a consumable the hub called resettable: a battery's level comes back by itself.
  const offered = family === 'consumables' && row.item?.resettable === true
  return {
    key,
    deviceId: row.deviceId,
    name: row.name,
    place: row.place,
    item: row.item === null ? null : { key: row.item.key, name: row.item.name },
    value: sent ? context.say('dashboards.attention.sent') : valueOf(row, context),
    tone: sent ? 'neutral' : TONES[family],
    replace: sent ? 'sent' : offered ? 'offered' : null,
  }
}

function notRead(since: number | null, { say, clock }: AttentionContext): string {
  return since === null
    ? say('dashboards.attention.notRead')
    : say('dashboards.attention.notReadSince', { time: clock(since) })
}

function sectionOf(
  family: DeviceAttentionFamilyId,
  read: AttentionRead,
  context: AttentionContext,
): AttentionSection {
  const { say } = context
  const head = { family, title: say(`dashboards.attention.${family}`), icon: ICONS[family] }
  const blind = (text: string, short?: string): AttentionSection => ({
    ...head,
    count: DASH,
    tone: 'neutral',
    rows: [],
    message: { text, good: false, ...(short !== undefined && { short }) },
    note: null,
  })
  if (read.status === 'pending') return blind(say('dashboards.attention.reading'))
  // The hour it was last read at is said where there is a line for it.
  if (read.status === 'failed') return blind(notRead(read.since, context), notRead(null, context))
  const told = read.answer.families[family]
  // Not asked for, or not read by the hub: neither is a count.
  if (told === null || told.state === 'unread') return blind(notRead(null, context))
  const unread = told.unread > 0 ? say('dashboards.attention.unread', { count: told.unread }) : null
  if (told.total === 0) {
    return unread === null
      ? {
          ...head,
          count: '0',
          tone: 'success',
          rows: [],
          message: { text: say('dashboards.attention.fine'), good: true },
          note: null,
        }
      : // None wrong among the ones that told: with some silent, that is no all-clear.
        {
          ...head,
          count: DASH,
          tone: 'neutral',
          rows: [],
          message: { text: unread, good: false },
          note: null,
        }
  }
  const rows = told.rows.map((row) => rowOf(family, row, context))
  const more = told.total - rows.length
  const beyond = more > 0 ? say('dashboards.attention.more', { count: more }) : null
  const open = rows.filter((row) => context.unconfirmed?.has(row.key) === true)
  const [first] = open
  // Plain words under the rows: the mark was sent and the device never said it was done.
  const unconfirmed =
    first === undefined
      ? null
      : open.length > 1
        ? say('dashboards.attention.unconfirmedCount', { count: open.length })
        : say('dashboards.attention.unconfirmed', {
            item: first.item?.name ?? first.name,
            device: first.name,
          })
  return {
    ...head,
    count: String(told.total),
    tone: TONES[family],
    rows,
    message: null,
    note: [unconfirmed, beyond, unread].filter((one) => one !== null).join(' · ') || null,
  }
}

/** Every family the tile shows, whole: what the sheet behind the title lists. */
export function attentionSections(
  read: AttentionRead,
  show: AttentionShow,
  context: AttentionContext,
): readonly AttentionSection[] {
  return familiesOf(show).map((family) => sectionOf(family, read, context))
}

export interface AttentionCount {
  readonly family: DeviceAttentionFamilyId
  readonly icon: string
  readonly count: string
  readonly label: string
  readonly tone: AttentionTone
}

export type AttentionFace =
  | {
      readonly form: 'badge' | 'pill'
      readonly icon: string
      readonly name: string
      readonly line: string
      readonly tone: AttentionTone
    }
  | { readonly form: 'counts'; readonly counts: readonly AttentionCount[] }
  | {
      readonly form: 'list'
      readonly columns: 1 | 2
      /** The room is said after the name. */
      readonly places: boolean
      /** A row may carry its "mark as replaced": only where there is the room of a finger for it. */
      readonly actions: boolean
      /** The title of each section is drawn; the rows are the ones that fit. */
      readonly sections: readonly AttentionSection[]
    }

/** The lines of a tile of `h` rows: its title is one of them. */
const linesOf = ({ h }: GridSize): number => 3 * h
const WIDE = 4

const known = (section: AttentionSection): number | null =>
  section.count === DASH ? null : Number.parseInt(section.count, 10)

const briefly = (section: AttentionSection, say: Say): string =>
  section.message?.short ?? section.message?.text ?? say('dashboards.attention.notRead')

/**
 * All the families as one. With a family unknown, what the others count is still said, marked as
 * not all of it ("2+"): rows that are known are not hidden behind a dash. Nothing counted and a
 * family unknown stays a dash, never "all fine".
 */
function together(sections: readonly AttentionSection[], say: Say): AttentionSection {
  const counts = sections.map(known)
  const total = counts.reduce<number>((sum, count) => sum + (count ?? 0), 0)
  const blind = sections.find((section) => known(section) === null)
  const unknown = blind !== undefined && total === 0
  const rows = sections.flatMap((section) => section.rows)
  return {
    family: 'batteries',
    title: say('dashboards.attention.all'),
    icon: 'wrench',
    count: unknown ? DASH : blind !== undefined ? `${total}+` : String(total),
    tone: unknown
      ? 'neutral'
      : total === 0
        ? 'success'
        : sections.some((section) => section.tone === 'danger')
          ? 'danger'
          : 'warning',
    rows,
    message:
      blind?.message ?? sections.find((section) => section.message !== null)?.message ?? null,
    note: null,
    ...(blind !== undefined && !unknown && { partial: briefly(blind, say) }),
  }
}

function shortLine(one: AttentionSection, show: AttentionShow, say: Say): string {
  const count = known(one)
  if (count === null) return briefly(one, say)
  if (count === 0) return say('dashboards.attention.fine')
  return show === 'all' || show === 'offline'
    ? one.count
    : say(`dashboards.attention.${show}Count`, { count })
}

function pillLine(one: AttentionSection, show: AttentionShow, say: Say): string {
  const [worst] = one.rows
  const short = shortLine(one, show, say)
  if (worst === undefined || known(one) === null) return short
  // What is missing from the count is said before any name.
  if (one.partial !== undefined) return `${short} · ${one.partial}`
  if (show === 'batteries') return `${short} · ${worst.value}`
  return show === 'all' ? `${short} · ${worst.name}` : (worst.item?.name ?? worst.name)
}

/** The rows each section keeps when `lines` lines are shared among them, a line at a time. */
function shared(
  sections: readonly AttentionSection[],
  lines: number,
  columns: number,
): readonly AttentionSection[] {
  // A section that says something in the place of its rows, or under them, takes a line for it.
  const needs = sections.map((section) =>
    section.message !== null ? 1 : Math.ceil(section.rows.length / columns),
  )
  const notes = sections.map((section): number => (section.note !== null ? 1 : 0))
  const given = sections.map(() => 0)
  let left = lines - sections.length - notes.reduce((sum, note) => sum + note, 0)
  while (left > 0 && given.some((lines, i) => lines < (needs[i] ?? 0))) {
    for (const [i, need] of needs.entries()) {
      if (left > 0 && (given[i] ?? 0) < need) {
        given[i] = (given[i] ?? 0) + 1
        left -= 1
      }
    }
  }
  return sections.map((section, i) => ({
    ...section,
    rows: section.rows.slice(0, (given[i] ?? 0) * columns),
  }))
}

/** What a tile of this size draws of the sections. Nothing in it scrolls: what does not fit is behind the title. */
export function attentionFace(
  sections: readonly AttentionSection[],
  show: AttentionShow,
  size: GridSize,
  say: Say,
): AttentionFace {
  const one = show === 'all' ? together(sections, say) : (sections[0] ?? together([], say))
  if (size.h < 2) {
    if (show === 'all' && size.w >= WIDE) {
      return {
        form: 'counts',
        counts: sections.map(({ family, icon, count, tone }) => ({
          family,
          icon,
          count,
          tone,
          label: say(`dashboards.attention.${family}Label`),
        })),
      }
    }
    return size.w < 2
      ? {
          form: 'badge',
          icon: one.icon,
          name: say(`dashboards.attention.${show}Short`),
          line: shortLine(one, show, say),
          tone: one.tone,
        }
      : {
          form: 'pill',
          icon: one.icon,
          name: one.title,
          line: pillLine(one, show, say),
          tone: one.tone,
        }
  }
  const wide = size.w >= WIDE
  const lines = linesOf(size)
  if (show === 'all') {
    const columns = wide ? 2 : 1
    return {
      form: 'list',
      columns,
      places: false,
      actions: false,
      sections: shared(sections, lines, columns),
    }
  }
  const fits = one.rows.length <= lines - 1 - (one.note !== null ? 1 : 0)
  const columns = wide && !fits ? 2 : 1
  return {
    form: 'list',
    columns,
    places: wide && columns === 1,
    actions: wide && columns === 1,
    sections: shared([one], lines, columns),
  }
}
