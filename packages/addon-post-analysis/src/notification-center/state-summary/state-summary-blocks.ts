/**
 * A state summary DRAWN (planning#1607): the same items its text lists, as the rows of one list. A
 * section is a state ("Offline"), a device (its consumables) or a node (its updates). Pure.
 */
import { silencedNoteSection } from './silenced-note.js'
import {
  fitNotificationList,
  type NotificationListBlock,
  type NotificationListRow,
  type NotificationListSection,
  type NotificationListTone,
} from '@dominevo/types'
import { type DeviceDisplayParts, frozenDeviceParts } from '../device-directory.js'
import { localizedRowParams } from '../localized-text-params.js'
import type { NcStateItem } from './state-model.js'
import {
  lineOf,
  listedOrder,
  type NcStateSectionResult,
  sectionTitle,
  sinceText,
  type StateWording,
  updatesOf,
} from './state-summary.js'
import { updateSections } from '../update-list.js'

/** How the line of one key is drawn. A `*Param` names a param, everything else a catalog key. */
interface RowShape {
  readonly tone: NotificationListTone
  /** The section it stands in. Absent = its state section, its node's or its device's. */
  readonly section?: string
  /** The row's title. Absent = the device, with its type as the second line. */
  readonly title?: string
  readonly titleParam?: string
  readonly detail?: string
  readonly detailParam?: string
  /** Absent = nothing at the end of the row. */
  readonly value?: string
}

const SINCE = 'summary.row.since'
const PERCENT = 'summary.row.percent'

const TO_REPLACE: RowShape = { tone: 'warning', titleParam: 'item', value: 'summary.row.replace' }
const FULL: RowShape = { ...TO_REPLACE, value: 'summary.row.full' }
const NEARLY_EMPTY: RowShape = { ...TO_REPLACE, value: 'summary.row.nearly-empty' }
const RUNNING_OUT: RowShape = { ...TO_REPLACE, value: 'summary.row.running-out' }
const EMPTY: RowShape = { ...TO_REPLACE, tone: 'danger', value: 'summary.row.empty' }
const LEVEL: RowShape = { ...TO_REPLACE, value: PERCENT }
const LOW: RowShape = { tone: 'warning', section: 'summary.row.battery-reported' }
const CHARGED: RowShape = { tone: 'success', section: 'summary.row.battery-normal' }

const ROW_SHAPES: Readonly<Record<string, RowShape>> = {
  'summary.line.device-offline': { tone: 'danger', section: 'summary.row.offline', value: SINCE },
  'summary.line.device-online': { tone: 'success', section: 'summary.row.online', value: SINCE },
  'summary.line.device-disabled': { tone: 'muted', section: 'summary.row.disabled', value: SINCE },
  'summary.line.stream-offline': { tone: 'danger', value: SINCE },
  'summary.line.stream-offline.profiled': {
    tone: 'danger',
    detail: 'summary.row.profile',
    value: SINCE,
  },
  'summary.line.detection-blind': { tone: 'warning', value: SINCE },
  'summary.line.node-offline': {
    tone: 'danger',
    titleParam: 'nodeId',
    detail: 'summary.row.node-offline',
    value: SINCE,
  },
  'summary.line.node-inference-unavailable': {
    tone: 'warning',
    titleParam: 'nodeId',
    detail: 'summary.row.node-inference-unavailable',
    value: SINCE,
  },
  'summary.line.node-decode-failed': {
    tone: 'warning',
    titleParam: 'nodeId',
    detail: 'summary.row.node-decode-failed',
    value: SINCE,
  },
  'summary.line.addon-crash-loop': {
    tone: 'danger',
    titleParam: 'addons',
    detailParam: 'nodeId',
    value: SINCE,
  },
  'summary.line.consumable.part': LEVEL,
  'summary.line.consumable.part.unmeasured': TO_REPLACE,
  'summary.line.consumable.tank': NEARLY_EMPTY,
  'summary.line.consumable.tank-full': FULL,
  'summary.line.consumable.tank.empty': EMPTY,
  'summary.line.consumable.product': RUNNING_OUT,
  'summary.line.consumable.product.empty': EMPTY,
  'summary.line.consumable.bin': FULL,
  // A burst words these with the sentence of the single notification.
  'system.device-consumable-low.body': LEVEL,
  'system.device-consumable-low.body.unmeasured': TO_REPLACE,
  'system.device-consumable-low.body.tank': NEARLY_EMPTY,
  'system.device-consumable-low.body.tank-full': FULL,
  'system.device-consumable-low.body.product': RUNNING_OUT,
  'system.device-consumable-low.body.bin': FULL,
  'system.device-consumable-normal.body': { ...LEVEL, tone: 'success' },
  'system.device-consumable-normal.body.unmeasured': {
    ...TO_REPLACE,
    tone: 'success',
    value: 'summary.row.ok',
  },
  'system.device-battery-low.body': {
    ...LOW,
    section: 'summary.row.battery-measured',
    value: PERCENT,
  },
  'system.device-battery-low.body.binary': LOW,
  'system.device-battery-low.body.unmeasured': LOW,
  'system.device-battery-normal.body': { ...CHARGED, value: PERCENT },
  'system.device-battery-normal.body.binary': CHARGED,
}

/** At or under this level a low battery or a worn part is red, not amber. */
const CRITICAL_PERCENT = 10

export interface StateDrawingInput extends StateWording {
  readonly sections: readonly NcStateSectionResult[]
  /** Rows of a burst that are in no state section, under a heading of their own. */
  readonly rest?: NotificationListSection
  /** Items left out for the recipient because they silenced the device (D1352). */
  readonly silencedCount?: number
}

/** The sections as one list, or `undefined` when there is no row to draw. */
export function stateSummaryBlocks(input: StateDrawingInput): NotificationListBlock[] | undefined {
  // All updates are one section per node, whatever state sections they come from.
  const updates = updatesOf(
    input,
    input.sections.flatMap(({ items }) => items),
  )
  const first = input.sections.find(({ items }) => items.some((item) => item.update !== undefined))
  const sections = input.sections.flatMap((section) => [
    ...(section === first ? updateSections(input.texts, updates) : []),
    ...sectionsOf(input, section),
  ])
  const list = fitNotificationList({
    kind: 'list',
    sections: [
      ...sections,
      ...(input.rest === undefined ? [] : [input.rest]),
      ...silencedNoteSection(input.texts, input.silencedCount),
    ],
  })
  return list === undefined ? undefined : [list]
}

function sectionsOf(
  input: StateDrawingInput,
  section: NcStateSectionResult,
): readonly NotificationListSection[] {
  if (section.status === 'unavailable') {
    const title = input.texts.text({ key: 'summary.row.unavailable' })
    return [{ title: sectionTitle(input, section), rows: [{ title, tone: 'muted', remark: true }] }]
  }
  // In the order the text lists them, each heading once.
  const byHeading = new Map<string, NotificationListRow[]>()
  for (const item of listedOrder(section.items, input.texts.language)) {
    if (item.update !== undefined) continue
    const heading = headingOf(input, section, item)
    const rows = byHeading.get(heading) ?? []
    const row = withRowDevice(stateItemRow(input, item), item.subject.deviceId)
    const brief = row.brief ?? briefOf(input, section, item, row)
    byHeading.set(heading, [...rows, brief === undefined ? row : { ...row, brief }])
  }
  return [...byHeading].map(([title, rows]) => ({ title, count: rows.length, rows }))
}

/**
 * The one line of an item, when its title and value do not say what happened: a time alone, or the
 * name of a device alone, is no news. A part of a device is named after it.
 */
function briefOf(
  input: StateDrawingInput,
  section: NcStateSectionResult,
  item: NcStateItem,
  { title, value }: NotificationListRow,
): string | undefined {
  if (section.id === 'consumables') {
    const device = item.device?.name ?? devicePartsOf(input, item)?.name
    if (device === undefined) return undefined
    return `${device}: ${[title, value].filter((part) => part !== undefined).join(' ')}`
  }
  const shape = shapeOf(item)
  const measured = shape?.value === PERCENT && shape.tone === 'warning'
  return measured ? undefined : lineOf(input, item)
}

function shapeOf({ lineKey }: NcStateItem): RowShape | undefined {
  return lineKey === undefined ? undefined : ROW_SHAPES[lineKey]
}

function headingOf(
  input: StateDrawingInput,
  section: NcStateSectionResult,
  item: NcStateItem,
): string {
  const own = shapeOf(item)?.section
  if (own !== undefined) return input.texts.text({ key: own })
  if (section.id === 'consumables') {
    const device = item.device?.name ?? devicePartsOf(input, item)?.name
    if (device !== undefined) return device
  }
  return sectionTitle(input, section)
}

function devicePartsOf(
  input: StateDrawingInput,
  { subject, params }: Pick<NcStateItem, 'subject' | 'params'>,
): DeviceDisplayParts | undefined {
  const { deviceId, deviceType } = subject
  if (deviceId === undefined) return undefined
  return frozenDeviceParts(
    {
      deviceId,
      deviceType,
      frozenName: params['deviceName'],
      frozenParentName: params['deviceParentName'],
      currentName: input.resolveName?.(deviceId),
    },
    input.texts.language,
  )
}

/** One item as a row. A line nobody gave a shape is the device over the line's own words. */
function stateItemRow(input: StateDrawingInput, item: NcStateItem): NotificationListRow {
  const shape = shapeOf(item)
  const device = devicePartsOf(input, item)
  if (shape === undefined) return sentenceRow(device?.name, lineOf(input, item))
  const { texts, nowMs, timeZone } = input
  const vars: Readonly<Record<string, string>> = {
    ...item.params,
    ...localizedRowParams(texts, item.params),
    since: item.since === undefined ? '' : sinceText(texts, item.since, nowMs, timeZone),
  }
  const word = (key: string | undefined, param?: string): string | undefined => {
    if (key !== undefined) return texts.text({ key, vars })
    return param === undefined ? undefined : vars[param]
  }
  const named = word(shape.title, shape.titleParam)
  const title = shape.titleParam === 'item' ? capital(named, texts.language) : named
  if ((title ?? device?.name ?? '').trim() === '')
    return sentenceRow(undefined, lineOf(input, item))
  const detail =
    word(shape.detail, shape.detailParam) ?? (title === undefined ? device?.type : undefined)
  const value = shape.value === SINCE && vars['since'] === '' ? undefined : word(shape.value)
  const tone = isCritical(shape, vars) ? 'danger' : shape.tone
  return {
    title: title ?? device?.name ?? '',
    ...(detail !== undefined ? { detail } : {}),
    ...(value !== undefined ? { value } : {}),
    // A time is read, not judged.
    ...(shape.value === SINCE ? {} : { valueTone: tone }),
    tone,
  }
}

/** A noun that opens a row. */
function capital(title: string | undefined, language: string): string | undefined {
  if (title === undefined) return undefined
  return `${title.slice(0, 1).toLocaleUpperCase(language)}${title.slice(1)}`
}

function isCritical(shape: RowShape, vars: Readonly<Record<string, string>>): boolean {
  if (shape.value !== PERCENT || shape.tone !== 'warning') return false
  const level = Number(vars['percentage'] ?? Number.NaN)
  return level <= CRITICAL_PERCENT
}

/** A sentence as a row, under the name it is about; closed, it is the sentence that is said. */
/** The row with the device it is about (D1352): what a reader offers per row is asked about it. */
export function withRowDevice(
  row: NotificationListRow,
  deviceId: number | undefined,
): NotificationListRow {
  return deviceId === undefined || !Number.isInteger(deviceId) || deviceId <= 0
    ? row
    : { ...row, deviceId }
}

export function sentenceRow(
  name: string | undefined,
  sentence: string,
  tone: NotificationListTone = 'info',
): NotificationListRow {
  if (name === undefined) return { title: sentence, brief: sentence, tone }
  const brief = sentence.includes(name) ? sentence : `${name}: ${sentence}`
  return { title: name, detail: sentence, brief, tone }
}
