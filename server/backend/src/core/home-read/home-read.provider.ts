/**
 * The provider of `home-read` (planning#1665): eight short questions about a home, each answered
 * from the CALLER's own reads. It decides nothing about who may see what: a device, a camera or a
 * calendar the caller cannot read never reaches it.
 */
import {
  BatteryStatusSchema,
  type CalendarEvent,
  type ConsumableItem,
  ConsumablesStatusSchema,
  DeviceFeature,
  HOME_READ_MAX_ROWS,
  type HomeAnswer,
  type HomeBlock,
  type HomeCell,
  type HomeDeviceRow,
  type HomeEventsInput,
  type HomeLabel,
  type HomeUnread,
  type IHomeReadProvider,
  isGroupingDeviceType,
  NC_CONSUMABLE_LOW_PERCENT_DEFAULT,
} from '@dominevo/types'
import { homeCamera, type Wait } from './home-camera.js'
import { answer, dayText, type NotRead, notRead, timeText, unreadOf } from './home-answer.js'
import {
  devicesFor,
  knownDevices,
  namedOf,
  noSuch,
  type PlacedDevice,
  placedDevices,
  type ReadRow,
  rowsOf,
} from './home-devices.js'
import { homeEnergy } from './home-energy.js'
import { findNamed } from './home-names.js'
import { isActive } from './home-state.js'
import { type DeviceRead, readStatuses } from './home-statuses.js'
import { homeWeather } from './home-weather.js'
import type { HomeReads, HomeSightings } from './ports.js'

const MINUTE_MS = 60_000
/** What a person would not call on or open: they report a state all the time. */
const NEVER_ACTIVE: ReadonlySet<string> = new Set(['camera', 'sensor', 'other'])
const pause: Wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const CARE_CAPS = ['battery', 'consumables']

type Table = Extract<HomeBlock, { type: 'table' }>

/** What says on or off, and can be switched where it stands. A card without that is still an answer. */
async function withControls(
  reads: HomeReads,
  rows: readonly HomeDeviceRow[],
): Promise<HomeDeviceRow[]> {
  const asked = rows.filter(
    ({ kind, state }) =>
      (kind === 'light' || kind === 'switch') && (state === 'on' || state === 'off'),
  )
  const ids = asked.map(({ deviceId }) => deviceId)
  const may = ids.length === 0 ? null : await reads.switchable(ids).catch(() => null)
  return rows.map((row) => (may?.has(row.deviceId) ? { ...row, control: 'power' } : row))
}

/** The rows shown, and what is not known of ALL the ones that were read. */
async function devicesAnswer(
  reads: HomeReads,
  shown: readonly ReadRow[],
  parts: Partial<HomeAnswer['about']> & Pick<HomeAnswer, 'hint' | 'unread'>,
): Promise<HomeAnswer> {
  const about = { ...parts, count: shown.length }
  if (shown.length === 0) return answer(about)
  const rows = await withControls(
    reads,
    shown.slice(0, HOME_READ_MAX_ROWS).map(({ row }) => row),
  )
  return answer({
    ...about,
    block: { type: 'devices', rows },
    more: shown.length - rows.length,
  })
}

const column = (label: HomeLabel, unit: string | null = null) => ({ label, unit })

function tableAnswer(
  columns: Table['columns'],
  rows: Table['rows'],
  parts: Partial<HomeAnswer['about']> & {
    readonly none: string
    readonly hint?: string | null
    readonly unread?: HomeUnread | null
  },
): HomeAnswer {
  const count = parts.count ?? rows.length
  const about = { place: parts.place ?? null, count, atLeast: parts.atLeast ?? false }
  const unread = parts.unread ?? null
  if (rows.length === 0) return answer({ ...about, unread, hint: parts.hint ?? parts.none })
  const shown = rows.slice(0, HOME_READ_MAX_ROWS)
  return answer({
    ...about,
    block: { type: 'table', columns, rows: shown },
    more: Math.max(0, count - shown.length),
    hint: parts.hint ?? null,
    unread,
  })
}

function midnight(nowMs: number, addDays = 0): number {
  const at = new Date(nowMs)
  return new Date(at.getFullYear(), at.getMonth(), at.getDate() + addDays).getTime()
}

/** An all-day event is kept at UTC midnight of its date, so its day is read in UTC. */
function eventDay(event: CalendarEvent): string {
  return event.allDay
    ? new Date(event.startMs).toISOString().slice(0, 10)
    : dayText(new Date(event.startMs))
}

const hasBattery = (device: PlacedDevice): boolean =>
  device.features?.includes(DeviceFeature.BatteryOperated) === true

/** Nothing says now what it has: a battery, or a part to look after, is not ruled out. */
const mayNeedCare = (device: PlacedDevice): boolean =>
  !device.capsKnown && (hasBattery(device) || !isGroupingDeviceType(device.type))

/** What it is asked about its care: what it has now, and the battery it was declared with. */
function careCapsOf(
  device: PlacedDevice,
  having: readonly { readonly cap: string; readonly ids: ReadonlySet<number> }[],
): readonly string[] {
  if (mayNeedCare(device)) return CARE_CAPS
  return having
    .filter(({ cap, ids }) => ids.has(device.id) || (cap === 'battery' && hasBattery(device)))
    .map(({ cap }) => cap)
}

function needsCare(item: ConsumableItem): boolean {
  if (item.status !== null) return item.status !== 'ok'
  // A bin fills up: its level says how full it is, so a low one is a good one.
  return (
    item.level !== null && item.kind !== 'waste' && item.level <= NC_CONSUMABLE_LOW_PERCENT_DEFAULT
  )
}

/** The low batteries and the parts to look after of one device, and why they are not all known. */
function careOf(read: DeviceRead): { rows: readonly HomeCell[][]; unread: NotRead | null } {
  const { device, statuses } = read
  const battery = BatteryStatusSchema.safeParse(statuses['battery'])
  const consumables = ConsumablesStatusSchema.safeParse(statuses['consumables'])
  // What an offline device last said is not how it is now.
  const level = battery.success && device.online ? battery.data.level : null
  const items = consumables.success && device.online ? consumables.data.items : []
  const low = level !== null && level <= NC_CONSUMABLE_LOW_PERCENT_DEFAULT
  const binary = battery.success && battery.data.binary === true
  const notReported =
    (battery.success && level === null) ||
    items.some((item) => item.level === null && item.status === null && !item.remaining)
  const missing = CARE_CAPS.map((cap) => notRead(read, cap)).find((item) => item !== null)
  return {
    rows: [
      ...(low ? [[device.name, 'battery', binary ? 'low' : `${Math.round(level)} %`]] : []),
      ...items
        .filter(needsCare)
        .map((item) => [
          device.name,
          item.label,
          item.status ?? (item.level === null ? null : `${Math.round(item.level)} %`),
        ]),
    ],
    unread:
      missing ??
      (notReported ? { name: device.name, reason: 'not_reported', sinceMs: null } : null),
  }
}

export function createHomeReadProvider(
  reads: HomeReads,
  now: () => number = Date.now,
  wait: Wait = pause,
): IHomeReadProvider {
  return {
    async devices(question) {
      const all = await knownDevices(reads)
      const { devices, place, hint } = devicesFor(all, question)
      const rows = await rowsOf(reads, devices)
      const { kind } = question
      // A sensor that may be a window is named as not known, and not counted as one.
      const shown =
        kind === 'door_or_window'
          ? rows.filter(({ row }) => row.kind === kind || question.name !== undefined)
          : rows
      return devicesAnswer(reads, shown, {
        place,
        hint,
        atLeast: shown.length < rows.length,
        unread: unreadIn(rows, now()),
      })
    },

    async active(question) {
      const all = await knownDevices(reads)
      const { devices, place, hint } = devicesFor(all, question)
      if (devices.length === 0) return answer({ place, count: 0, hint })
      const asked = await rowsOf(
        reads,
        devices.filter((device) => !NEVER_ACTIVE.has(device.kind) || device.mayBeOpening),
      )
      const rows = asked.filter(({ stateless }) => !stateless)
      if (asked.length > 0 && rows.length === 0) {
        return answer({
          place,
          count: 0,
          hint: 'What is there does not say whether it is on or open.',
        })
      }
      const unread = unreadIn(rows, now())
      const active = rows.filter(({ row }) => isActive(row.state))
      return devicesAnswer(reads, active, {
        place,
        atLeast: unread !== null,
        unread,
        hint:
          active.length > 0
            ? null
            : unread === null
              ? 'Nothing is on, open, unlocked, playing or running there.'
              : 'Of what could be read, nothing is on, open, unlocked, playing or running there. Name what could not be read.',
      })
    },

    async batteries() {
      const [devices, ...having] = await Promise.all([
        placedDevices(reads),
        ...CARE_CAPS.map(async (cap) => ({ cap, ids: new Set(await reads.devicesWith([cap])) })),
      ])
      const asked = devices
        .map((device) => ({
          device,
          caps: careCapsOf(device, having),
        }))
        .filter(({ caps }) => caps.length > 0)
        // Not all of those left out are named: the ones that surely have a battery come first.
        .toSorted((a, b) => Number(hasBattery(b.device)) - Number(hasBattery(a.device)))
      const care = (await readStatuses(reads, asked)).map(careOf)
      const unread = unreadOf(
        care.map((one) => one.unread),
        now(),
      )
      return tableAnswer(
        [column('device'), column('item'), column('level')],
        care.flatMap((one) => one.rows),
        {
          atLeast: unread !== null,
          unread,
          none:
            asked.length === 0
              ? 'No device reports a battery or a part to look after.'
              : unread === null
                ? 'No battery is low and nothing has to be replaced, refilled or emptied.'
                : 'Of what could be read, no battery is low and nothing has to be replaced, refilled or emptied. Name what could not be read.',
        },
      )
    },

    async events(question) {
      const all = (await placedDevices(reads)).filter((device) => device.isCamera)
      if (all.length === 0) return answer({ count: 0, hint: 'There is no camera.' })
      const asked = question.camera
      const cameras = asked === undefined ? all : findNamed(all, asked, namedOf).best
      if (cameras.length === 0) {
        return answer({ count: 0, hint: noSuch('camera', all.map(namedOf), asked ?? '') })
      }
      const seen = await reads.sightings({
        cameraIds: cameras.map((camera) => camera.id),
        what: question.what ?? null,
        minutes: Math.max(1, Math.ceil((now() - midnight(now())) / MINUTE_MS)),
      })
      return eventsAnswer(cameras, question, seen, now())
    },

    camera: (question) => homeCamera(reads, question, now, wait),

    weather: (question) => homeWeather(reads, question, now()),

    async calendar(question) {
      const from = midnight(now())
      const to = midnight(now(), question.days ?? 1)
      const today = dayText(new Date(from))
      const last = dayText(new Date(midnight(now(), (question.days ?? 1) - 1)))
      // All-day events live at UTC midnight: read a day wider, then keep the dates asked for.
      const read = await reads.calendar(
        midnight(now(), -1),
        midnight(now(), (question.days ?? 1) + 1),
      )
      const events = read.events
        .filter((event) =>
          event.allDay
            ? new Date(event.endMs - 1).toISOString().slice(0, 10) >= today &&
              eventDay(event) <= last
            : event.endMs > from && event.startMs < to,
        )
        .toSorted((a, b) => a.startMs - b.startMs)
      const unread = unreadOf(
        read.unread.map(({ name }) => ({
          name,
          reason: 'no_answer',
          sinceMs: null,
        })),
        now(),
      )
      return tableAnswer(
        [column('day'), column('time'), column('title')],
        events.map((event) => [
          eventDay(event),
          event.allDay ? null : timeText(event.startMs),
          event.title,
        ]),
        {
          atLeast: unread !== null,
          unread,
          none:
            unread === null
              ? 'No event in the calendars for those days.'
              : 'No event for those days in the calendars that could be read. Name what could not be read.',
        },
      )
    },

    energy: () => homeEnergy(reads, now()),
  }
}

const unreadIn = (rows: readonly ReadRow[], nowMs: number): HomeUnread | null =>
  unreadOf(
    rows.map(({ unread }) => unread),
    nowMs,
  )

function eventsAnswer(
  cameras: readonly PlacedDevice[],
  question: HomeEventsInput,
  seen: HomeSightings,
  nowMs: number,
): HomeAnswer {
  const silent = new Set(seen.unreadCameraIds)
  if (cameras.every((camera) => silent.has(camera.id))) {
    throw new Error('The events of the cameras could not be read')
  }
  const fromMs = midnight(nowMs)
  // An offline camera has what it saw before, and nothing since.
  const unread = unreadOf(
    cameras.map((camera): NotRead | null => {
      if (!camera.online) {
        return { name: camera.name, reason: 'offline', sinceMs: camera.lastSeenAt ?? null }
      }
      return silent.has(camera.id)
        ? { name: camera.name, reason: 'no_answer', sinceMs: null }
        : null
    }),
    nowMs,
  )
  const names = new Map(cameras.map((camera) => [camera.id, camera.name]))
  const [only] = cameras
  const rows = seen.items
    .filter((item) => item.firstSeen >= fromMs)
    .toSorted((a, b) => b.firstSeen - a.firstSeen)
    .map((item) => [timeText(item.firstSeen), names.get(item.deviceId) ?? null, item.className])
  return tableAnswer([column('time'), column('camera'), column('what')], rows, {
    place: question.camera !== undefined && cameras.length === 1 ? (only?.name ?? null) : null,
    count: rows.length + seen.leftOut,
    // Not known whether there is more: say so rather than give a total nobody checked.
    atLeast: seen.mayBeMore !== false || unread !== null,
    unread,
    none:
      unread === null
        ? 'The cameras saw nothing like that today.'
        : 'The cameras that could be read saw nothing like that today. Name what could not be read.',
  })
}
