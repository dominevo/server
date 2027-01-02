/**
 * The STATE SUMMARY of one rule, collected and worded (D647). Pure.
 *
 * Collect: every section the rule reports reads its state, and every item is
 * judged by the RULE — `evaluateRule` on the raise the instant path sends for
 * that state, with the rule's own filters (deviceIds, excludeDeviceIds,
 * deviceTypes, nodeIds, packageNames, the consumable threshold). An item the
 * rule would have been silent about is not in its summary. A muted device is
 * not either, exactly as its instant event would have been dropped.
 *
 * The rule's `serviceValue` gate is judged once, for the summary and not per item: when it does not
 * let the rule notify there is no summary, not one with empty sections (planning#1662).
 *
 * Word: one block per section that has something to say. A section whose state
 * could not be read says "unavailable" — never nothing, which would read as
 * "none" (D49). A section with nothing open is left out: a cleared item is not
 * news. Every word is a catalog key, so the summary is in the notification
 * language.
 */
import { withSilencedNote } from './silenced-note.js'
import {
  type NcRule,
  type NcRuleInput,
  type NcServiceGateReading,
  serviceGateOf,
} from '@dominevo/types'
import { ncClockText } from '../clock-text.js'
import { frozenDeviceLabel, type NcDeviceNameResolver } from '../device-directory.js'
import { localizedRowParams } from '../localized-text-params.js'
import {
  evaluateRule,
  NC_SYSTEM_DEVICE_ID,
  type NcRuleSubject,
  type NcServiceGateLookup,
} from '../rule-engine.js'
import type { NcTextCatalog } from '../text-catalog.js'
import { type NcUpdateFact, updatesText } from '../update-list.js'
import { type NcUpdateTitle, updateTitleOf } from '../update-title.js'
import type { NcConsumableHistoryFacts } from './consumable-history.js'
import { singleConsumableText } from './single-consumable.js'
import type { NcReleasedImage } from './state-summary-stamps.js'
import { HUB_NODE } from './system-state-ledger.js'
import {
  excludedGroupsOfRule,
  NC_STATE_SECTION_VAR,
  type NcStateItem,
  type NcStateItemDevice,
  type NcStateSectionId,
  type NcStateSources,
  sectionsOfRule,
  summaryCondition,
} from './state-model.js'

export interface NcStateSectionResult {
  readonly id: NcStateSectionId
  readonly status: 'read' | 'unavailable'
  readonly items: readonly NcStateItem[]
  /** Why it is unavailable. */
  readonly reason?: string
  /** Items of this section left out because the recipient silenced the device. Absent = none. */
  readonly silencedCount?: number
}

/** Why an item the state held is not in the summary. */
export type NcStateItemDrop = 'muted' | string

export interface NcStateSummary {
  readonly sections: readonly NcStateSectionResult[]
  readonly itemCount: number
  readonly unavailableCount: number
  /** Items left out, by reason — a filter name, `kinds`, or `muted`. */
  readonly dropped: Readonly<Record<NcStateItemDrop, number>>
  /** Kind groups the rule names that have no section (backups & exports). */
  readonly excludedGroups: readonly string[]
  /** The rule's `serviceValue` gate as it read for this summary; absent when the rule has none. */
  readonly serviceValue?: NcServiceGateReading
  /** Items left out for this recipient because they silenced the device (D1352). Absent = none. */
  readonly silencedCount?: number
}

export interface NcStateSummaryInput {
  readonly rule: NcRule | NcRuleInput
  readonly sources: NcStateSources
  readonly nowMs: number
  readonly isMuted: (deviceId: number) => boolean
  /** Has every recipient of the rule had this released image? It is said once. Absent = no. */
  readonly saidImage?: (image: NcReleasedImage) => boolean
  /** What the rule's `serviceValue` gate reads now, as its owner reads it. Absent = not known. */
  readonly services?: NcServiceGateLookup
}

const NO_SUMMARY: NcStateSummary = {
  sections: [],
  itemCount: 0,
  unavailableCount: 0,
  dropped: {},
  excludedGroups: [],
}

/** The service value of the rule does not let it notify now: there is no summary to send. */
export function isHeldByServiceValue({ serviceValue }: NcStateSummary): boolean {
  return serviceValue?.passes === false
}

/** Nothing to say: no item, and every section READ. Such a summary is not sent. */
export function isEmptyStateSummary(summary: NcStateSummary): boolean {
  return summary.itemCount === 0 && summary.unavailableCount === 0
}

export function collectStateSummary(input: NcStateSummaryInput): NcStateSummary {
  const condition = input.rule.conditions.systemEvent
  if (condition === undefined) return NO_SUMMARY
  const { serviceValue: gate, ...conditions } = input.rule.conditions
  const serviceValue =
    gate === undefined
      ? undefined
      : (input.services?.(gate, input.rule.ownerUserId) ?? serviceGateOf(gate, undefined))
  if (serviceValue?.passes === false) return { ...NO_SUMMARY, serviceValue }
  // The rule the items are judged by: its own filters, its kinds widened to
  // the sections it reports, and no active-hours schedule — the summary's
  // send time is its schedule, and the save guard refuses a second one. Its
  // service value is judged above.
  const judge: NcRuleInput = {
    ...input.rule,
    conditions: { ...conditions, systemEvent: summaryCondition(condition) },
    schedule: undefined,
    systemEventDelivery: undefined,
  }
  const dropped: Record<string, number> = {}
  const drop = (reason: string): void => {
    dropped[reason] = (dropped[reason] ?? 0) + 1
  }
  const sections: NcStateSectionResult[] = []
  for (const id of sectionsOfRule(condition)) {
    const read = input.sources.read(id, input.nowMs)
    if (!read.answered) {
      sections.push({ id, status: 'unavailable', items: [], reason: read.reason })
      continue
    }
    const items = read.items.filter((item) => {
      const deviceId = item.subject.deviceId
      if (deviceId !== undefined && input.isMuted(deviceId)) {
        drop('muted')
        return false
      }
      if (releasedImagesOf([item]).some((image) => input.saidImage?.(image) === true)) {
        drop('said-once')
        return false
      }
      const verdict = evaluateRule(judge, ruleSubjectOf(item, input.nowMs))
      if (verdict.matched) return true
      drop(verdict.excludedBySystemEventFilter ?? verdict.failedCondition ?? 'unknown')
      return false
    })
    sections.push({ id, status: 'read', items: items.toSorted(bySince) })
  }
  return {
    sections,
    itemCount: itemCountOf(sections),
    unavailableCount: sections.filter((section) => section.status === 'unavailable').length,
    dropped,
    excludedGroups: excludedGroupsOfRule(condition),
    ...(serviceValue === undefined ? {} : { serviceValue }),
  }
}

function itemCountOf(sections: readonly NcStateSectionResult[]): number {
  return sections.reduce((sum, section) => sum + section.items.length, 0)
}

/** The summary for a recipient who has had these images already. */
export function withoutImages(
  summary: NcStateSummary,
  had: (image: NcReleasedImage) => boolean,
): NcStateSummary {
  const sections = summary.sections.map((section) => ({
    ...section,
    items: section.items.filter((item) => !releasedImagesOf([item]).some(had)),
  }))
  return { ...summary, sections, itemCount: itemCountOf(sections) }
}

/**
 * The summary for a recipient who stopped these cameras for themselves (planning#1504), or silenced
 * these devices (D1352). An item left out for a silence is counted, so the summary can say so.
 */
export function withoutDevices(
  summary: NcStateSummary,
  stopped: ReadonlySet<number>,
  silenced: ReadonlySet<number> = new Set(),
): NcStateSummary {
  const isOut = (deviceId: number | undefined): boolean =>
    stopped.has(deviceId ?? -1) || silenced.has(deviceId ?? -1)
  const silencedIn = (items: readonly NcStateItem[]): number =>
    items.filter(
      ({ subject }) => !stopped.has(subject.deviceId ?? -1) && silenced.has(subject.deviceId ?? -1),
    ).length
  const silencedCount = silencedIn(summary.sections.flatMap(({ items }) => items))
  const sections = summary.sections.map((section) => {
    const own = silencedIn(section.items)
    return {
      ...section,
      items: section.items.filter(({ subject }) => !isOut(subject.deviceId)),
      ...(own > 0 ? { silencedCount: own } : {}),
    }
  })
  return {
    ...summary,
    sections,
    itemCount: itemCountOf(sections),
    ...(silencedCount > 0 ? { silencedCount } : {}),
  }
}

/** The devices the items of a summary are about. */
export function devicesOfSummary(summary: NcStateSummary): readonly number[] {
  const items = summary.sections.flatMap((section) => section.items)
  return [...new Set(items.flatMap(({ subject }) => subject.deviceId ?? []))]
}

/** The released images these items name: each is said once, and stands on the page of its node. */
export function releasedImagesOf(items: readonly NcStateItem[]): readonly NcReleasedImage[] {
  return items.flatMap(({ subject, params }) => {
    const version = params['latestVersion']
    if (subject.kind !== 'wrapper-update-available' || version === undefined) return []
    return [{ nodeId: subject.nodeId ?? HUB_NODE, version }]
  })
}

function bySince(a: NcStateItem, b: NcStateItem): number {
  return (a.since ?? 0) - (b.since ?? 0)
}

function ruleSubjectOf(item: NcStateItem, nowMs: number): NcRuleSubject {
  return {
    kind: 'system-event',
    recordId: `state:${item.subject.subject}`,
    deviceId: item.subject.deviceId ?? NC_SYSTEM_DEVICE_ID,
    timestamp: nowMs,
    classNames: [],
    zones: [],
    systemEvent: item.subject,
  }
}

// ── Words ────────────────────────────────────────────────────────────

/** One section's block, as a per-section row says it (D698). */
export interface NcStateSectionText {
  readonly id: NcStateSectionId
  /** The section's name — `summary.section.<id>` — `{{summarySection}}`. */
  readonly title: string
  /** The block exactly as the combined text carries it (the "unavailable" sentence included). */
  readonly text: string
  /**
   * What a per-section row's body says (review L3): the item lines WITHOUT the
   * heading the row's title already carries; the "unavailable" sentence as is.
   */
  readonly body: string
  /** The body with how many of its items were left out for the recipient's silence (D1352). */
  readonly said: string
  /** Items in the section — `0` for an unavailable one. */
  readonly count: number
  readonly status: NcStateSectionResult['status']
  /** The localized names of this section's named items, de-duplicated, in listed order. */
  readonly itemNames: readonly string[]
  /** The title of its own row, when it is about updates (planning#1678). */
  readonly updateTitle?: NcUpdateTitle
}

/** The summary as a notification says it. */
export interface NcStateSummaryText {
  /** Every section block, one after the other — `{{summaryText}}`. */
  readonly text: string
  /** Items reported — `{{summaryCount}}`. */
  readonly count: number
  /** One variable per section (`{{summaryBattery}}`, ...) — `''` when it has nothing. */
  readonly sectionVars: Readonly<Record<string, string>>
  /**
   * The localized names of the items the summary covers, de-duplicated, in the
   * order the summary lists them — `{{item}}` (planning#1256).
   */
  readonly itemNames: readonly string[]
  /** The sections that have something to say, in section order — what a split sends. */
  readonly sections: readonly NcStateSectionText[]
  /** The title of the whole, when updates are all it is about (planning#1678). */
  readonly updateTitle?: NcUpdateTitle
}

export interface NcStateSummaryTextInput {
  readonly texts: NcTextCatalog
  readonly summary: NcStateSummary
  readonly nowMs: number
  readonly timeZone?: string
  /** The directory's CURRENT name for a device; absent = the frozen names only. */
  readonly resolveName?: NcDeviceNameResolver
  /**
   * The summary of ONE consumable (planning#1498): what its level history said
   * (absent = unknown) and whether the rule is pinned to that device and item,
   * so the title already names it and the sentence needs no names.
   */
  readonly single?: {
    readonly facts?: NcConsumableHistoryFacts | undefined
    readonly pinned: boolean
  }
}

/** What wording one item needs. */
export type StateWording = Pick<
  NcStateSummaryTextInput,
  'texts' | 'nowMs' | 'timeZone' | 'resolveName'
>

const DAY_MS = 86_400_000

/** "07:12" when it began in the last day, "25 Sep, 07:12" before that. */
export function sinceText(
  texts: NcTextCatalog,
  sinceMs: number,
  nowMs: number,
  timeZone?: string,
): string {
  if (nowMs - sinceMs < DAY_MS) return ncClockText(texts.language, sinceMs, timeZone)
  return new Intl.DateTimeFormat(texts.language, {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    ...(timeZone !== undefined ? { timeZone } : {}),
  }).format(new Date(sinceMs))
}

function deviceLabelOf(input: StateWording, item: NcStateItem): string | undefined {
  const deviceId = item.subject.deviceId
  if (deviceId === undefined) return undefined
  return frozenDeviceLabel(
    deviceId,
    item.subject.deviceType,
    item.params['deviceName'],
    input.texts.language,
    item.params['deviceParentName'],
    input.resolveName?.(deviceId),
  )
}

export function lineOf(input: StateWording, item: NcStateItem): string {
  if (item.lineKey === undefined) return ''
  const since =
    item.since !== undefined ? sinceText(input.texts, item.since, input.nowMs, input.timeZone) : ''
  const deviceLabel = deviceLabelOf(input, item)
  return input.texts.text({
    key: item.lineKey,
    vars: {
      ...item.params,
      ...localizedRowParams(input.texts, item.params),
      since,
      ...(deviceLabel !== undefined ? { deviceLabel } : {}),
    },
  })
}

export function sectionTitle(input: StateWording, section: NcStateSectionResult): string {
  const key = `summary.section.${section.id}`
  const outcomes = new Set(section.items.map(({ update }) => update?.outcome))
  const [outcome] = outcomes
  const stated = `${key}.${outcome ?? ''}`
  // "Addon updates available": the plain name stays for a mix, and when an operator worded it.
  const says = outcomes.size === 1 && input.texts.has(stated) && !input.texts.isEdited(key)
  return input.texts.text({ key: says ? stated : key })
}

/** The title of a message about these items, when every one of them is an update. */
function updateTitleOfItems(
  input: StateWording,
  items: readonly NcStateItem[],
  split: boolean,
): { readonly updateTitle?: NcUpdateTitle } {
  if (items.some(({ update }) => update === undefined)) return {}
  const updateTitle = updateTitleOf(input.texts, updatesOf(input, items), split)
  return updateTitle === null ? {} : { updateTitle }
}

/** A section's words: its block, and the body a per-section row sends. `null` = nothing to say. */
function wordsOf(
  input: NcStateSummaryTextInput,
  section: NcStateSectionResult,
): {
  readonly block: string
  readonly body: string
  readonly itemNames: readonly string[]
} | null {
  const title = sectionTitle(input, section)
  if (section.status === 'unavailable') {
    const sentence = input.texts.text({
      key: 'summary.section.unavailable',
      vars: { section: title },
    })
    return { block: sentence, body: sentence, itemNames: [] }
  }
  if (section.items.length === 0) return null
  const ordered = listedOrder(section.items, input.texts.language)
  const lines = linesOf(input, ordered)
  return { block: `${title}:\n${lines}`, body: lines, itemNames: itemNamesOf(input, ordered) }
}

/** The items in the order the section LISTS them: per node or per device when it groups, else as read. */
export function listedOrder(
  items: readonly NcStateItem[],
  language: string,
): readonly NcStateItem[] {
  if (items.some((item) => item.device !== undefined)) {
    return groupByDevice(items, language).flatMap((group) => group.items)
  }
  return items
}

/**
 * `{{item}}` of a summary: the item names, in the notification language, the
 * way the single alert words them (`localizedRowParams`), de-duplicated.
 */
function itemNamesOf(
  input: NcStateSummaryTextInput,
  items: readonly NcStateItem[],
): readonly string[] {
  const names: string[] = []
  for (const item of items) {
    const name = localizedRowParams(input.texts, item.params)['item'] ?? item.params['item'] ?? ''
    if (name.length > 0 && !names.includes(name)) names.push(name)
  }
  return names
}

/** One bullet per item; an update under its node (D708), a consumable under its device. */
function linesOf(input: NcStateSummaryTextInput, items: readonly NcStateItem[]): string {
  const bullet = (item: NcStateItem): string => `• ${lineOf(input, item)}`
  const updates = updatesOf(input, items)
  if (updates.length > 0) return updatesText(input.texts, updates)
  if (items.some((item) => item.device !== undefined)) {
    return groupByDevice(items, input.texts.language)
      .flatMap((group) => [`${group.device.name}:`, ...group.items.map(bullet)])
      .join('\n')
  }
  return items.map(bullet).join('\n')
}

/** The updates among the items, a failure with since when it stands. */
export function updatesOf(
  { texts, nowMs, timeZone }: StateWording,
  items: readonly NcStateItem[],
): readonly NcUpdateFact[] {
  return items.flatMap(({ update, since }) => {
    if (update === undefined) return []
    if (update.outcome !== 'failed' || since === undefined) return [update]
    return [{ ...update, failedSince: sinceText(texts, since, nowMs, timeZone) }]
  })
}

interface NcDeviceGroup {
  readonly device: NcStateItemDevice
  readonly items: readonly NcStateItem[]
}

/** Consumables items under each device, devices ordered by name (D934). */
function groupByDevice(items: readonly NcStateItem[], language: string): readonly NcDeviceGroup[] {
  const groups = new Map<number, { device: NcStateItemDevice; items: NcStateItem[] }>()
  for (const item of items) {
    const device = item.device
    if (device === undefined) continue
    const group = groups.get(device.id)
    if (group === undefined) groups.set(device.id, { device, items: [item] })
    else group.items.push(item)
  }
  return [...groups.values()].toSorted((a, b) =>
    a.device.name.localeCompare(b.device.name, language),
  )
}

/** The one item of a summary that is exactly one consumable and nothing else (planning#1498). */
export function singleConsumableOf(summary: NcStateSummary): NcStateItem | null {
  if (summary.itemCount !== 1 || summary.unavailableCount !== 0) return null
  const section = summary.sections.find((candidate) => candidate.items.length > 0)
  const item = section?.items[0]
  return section?.id === 'consumables' && item !== undefined ? item : null
}

/** The plain sentence a one-consumable summary carries, instead of its heading and bullet. */
function singleWords(
  input: NcStateSummaryTextInput,
  item: NcStateItem,
  single: NonNullable<NcStateSummaryTextInput['single']>,
): { readonly sentence: string; readonly itemName: string } {
  const itemName = itemNamesOf(input, [item])[0] ?? ''
  const deviceId = item.subject.deviceId
  const device =
    (deviceId !== undefined ? input.resolveName?.(deviceId) : undefined) ??
    item.device?.name ??
    deviceLabelOf(input, item) ??
    ''
  const sentence = singleConsumableText({
    texts: input.texts,
    item,
    nowMs: input.nowMs,
    timeZone: input.timeZone,
    facts: single.facts,
    names: single.pinned ? undefined : { device, item: itemName },
  })
  return { sentence, itemName }
}

export function stateSummaryText(input: NcStateSummaryTextInput): NcStateSummaryText {
  const lone = singleConsumableOf(input.summary)
  if (lone !== null) return singleSummaryText(input, lone)
  const sectionVars: Record<string, string> = {}
  const sections: NcStateSectionText[] = []
  for (const section of input.summary.sections) {
    const words = wordsOf(input, section)
    sectionVars[NC_STATE_SECTION_VAR[section.id]] = words?.block ?? ''
    if (words === null) continue
    sections.push({
      id: section.id,
      title: sectionTitle(input, section),
      text: words.block,
      body: words.body,
      said: withSilencedNote(input.texts, words.body, section.silencedCount),
      count: section.items.length,
      status: section.status,
      itemNames: words.itemNames,
      ...updateTitleOfItems(input, section.items, true),
    })
  }
  return {
    text: withSilencedNote(input.texts, combinedText(input, sections), input.summary.silencedCount),
    count: input.summary.itemCount,
    sectionVars,
    itemNames: [...new Set(sections.flatMap((section) => section.itemNames))],
    sections,
    ...(input.summary.unavailableCount === 0
      ? updateTitleOfItems(
          input,
          input.summary.sections.flatMap(({ items }) => items),
          false,
        )
      : {}),
  }
}

/** Every section, one after the other. All updates are one list per node, where the first stands. */
function combinedText(
  input: NcStateSummaryTextInput,
  sections: readonly NcStateSectionText[],
): string {
  const updates = updatesOf(
    input,
    input.summary.sections.flatMap(({ items }) => items),
  )
  const listed = new Set(
    input.summary.sections
      .filter(({ items }) => items.some((item) => item.update !== undefined))
      .map(({ id }) => id),
  )
  const first = sections.find(({ id }) => listed.has(id))
  return sections
    .flatMap((section) => {
      if (section === first) return [updatesText(input.texts, updates)]
      return listed.has(section.id) ? [] : [section.text]
    })
    .join('\n')
}

function singleSummaryText(input: NcStateSummaryTextInput, item: NcStateItem): NcStateSummaryText {
  const { sentence, itemName } = singleWords(input, item, input.single ?? { pinned: false })
  const itemNames = itemName.length > 0 ? [itemName] : []
  const own = input.summary.sections.find(({ id }) => id === 'consumables')
  return {
    text: withSilencedNote(input.texts, sentence, input.summary.silencedCount),
    count: 1,
    // Every section of the summary has its variable, empty but the one that speaks.
    sectionVars: {
      ...Object.fromEntries(
        input.summary.sections.map((section) => [NC_STATE_SECTION_VAR[section.id], '']),
      ),
      [NC_STATE_SECTION_VAR.consumables]: sentence,
    },
    itemNames,
    sections: [
      {
        id: 'consumables',
        title: input.texts.text({ key: 'summary.section.consumables' }),
        text: sentence,
        body: sentence,
        said: withSilencedNote(input.texts, sentence, own?.silencedCount),
        count: 1,
        status: 'read',
        itemNames,
      },
    ],
  }
}
