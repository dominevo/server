/**
 * A burst of deliveries worded as a state summary.
 *
 * The evening digest (`state-summary.ts`) is the structure: a title that
 * counts the burst (`group.window.*` when every member is one kind, or the
 * section name when the kinds mix) and a body of bullet lines. A burst of
 * the bad edge (devices offline) uses that digest's section block, heading
 * included. A burst of the recovery edge uses the same bullets without the
 * "still offline" heading, which would describe the wrong fact. The title
 * does not use that heading either: the device-state section is named
 * "Offline or off" for both edges, so a recovery takes `group.window.device-online`.
 */

import {
  type NotificationListBlock,
  type NotificationListRow,
  type NotificationListTone,
  NC_SYSTEM_EVENT_CLASS_SPECS,
  type NcRule,
  type NcSystemEventKind,
} from '@dominevo/types'
import {
  frozenDeviceLabel,
  frozenDeviceParts,
  type NcDeviceNameResolver,
} from './device-directory.js'
import { audienceConcernsOf } from './audience/concerns.js'
import { withNotAnswering } from './alarm/alarm-not-answering-text.js'
import type { NcOutboxEntry } from './outbox.js'
import {
  NC_SYSTEM_DEVICE_ID,
  type NcListedDevice,
  type NcRuleSubject,
  type NcSystemEventSubject,
} from './rule-engine.js'
import type { NcTextCatalog } from './text-catalog.js'
import { updatePackages } from './event-intake.js'
import { latestUpdates, type NcUpdateFact, updateOfState } from './update-list.js'
import type { NcUpdateTitle } from './update-title.js'
import {
  NC_STATE_SUMMARY_SECTION_IDS,
  type NcStateItem,
  type NcStateSectionId,
  sectionKinds,
} from './state-summary/state-model.js'
import {
  type NcStateSectionResult,
  type NcStateSummary,
  stateSummaryText,
} from './state-summary/state-summary.js'
import {
  sentenceRow,
  stateSummaryBlocks,
  withRowDevice,
} from './state-summary/state-summary-blocks.js'
import { withSilencedNote } from './state-summary/silenced-note.js'
import { groupWindowTitleChoice } from './group-window-title.js'
import {
  NC_STATE_SUMMARY_BODY_KEY,
  NC_STATE_SUMMARY_TITLE_KEY,
  titleKeysOf,
} from './state-summary/state-summary-delivery.js'
import { isSafetyRow } from './safety-notification.js'
import { camerasOfRow } from './my-device-stop-verdict.js'
import { isAlarmIntrusionRow } from './snooze-exempt.js'

export interface GroupWindowSummaryInput {
  readonly rule: NcRule
  readonly entries: readonly NcOutboxEntry[]
  readonly texts: NcTextCatalog
  readonly nowMs: number
  readonly openedAt: number
  readonly targetId: string
  /** Deliveries of the burst left out because the recipient silenced their device (D1352). */
  readonly silencedCount?: number
  /** The directory's CURRENT name for a device; absent = the frozen names only. */
  readonly resolveName?: NcDeviceNameResolver
}

/** `null` when the burst has nothing that can be said — the caller sends each row on its own. */
export function groupWindowSubject(input: GroupWindowSummaryInput): NcRuleSubject | null {
  const built = burstText(input)
  if (built === null) return null
  const kind = summaryKind(input)
  const title = groupWindowTitleChoice(built.kinds)
  const members = input.entries.map((entry) => entry.payload.subject.systemEvent)
  // One that may make a sound, or that names a failure, decides for the burst (planning#1580).
  const silent = members.every((system) => system?.silent === true)
  const failure = members.some((system) => system?.failure === true)
  const safety = input.entries.some(isSafetyRow)
  // Its words are every member's: only who may see them all may read it (planning#1589).
  const concerns = input.entries.flatMap((entry) => audienceConcernsOf(entry))
  // Whose cameras it speaks for (planning#1504); one that is about none keeps it from being stopped.
  const cameras = input.entries.map((entry) => camerasOfRow(entry))
  const coveredDeviceIds = cameras.some((ids) => ids.length === 0)
    ? undefined
    : [...new Set(cameras.flat())]
  const listedDevices = listedDevicesOf(input.entries)
  return {
    kind: 'system-event',
    recordId: groupWindowRecordId(input.rule.id, input.targetId, input.openedAt),
    deviceId: NC_SYSTEM_DEVICE_ID,
    timestamp: input.nowMs,
    classNames: [],
    zones: [],
    systemEvent: {
      kind,
      ...(silent ? { silent: true as const } : {}),
      ...(failure ? { failure: true as const } : {}),
      ...(safety ? { safety: true as const } : {}),
      ...(concerns.length > 0 ? { concerns } : {}),
      ...(coveredDeviceIds !== undefined ? { coveredDeviceIds } : {}),
      ...(listedDevices.length > 0 ? { listedDevices } : {}),
      subject: `group-window:${input.rule.id}:${input.targetId}`,
      ...titleKeysOf(title?.titleKey ?? NC_STATE_SUMMARY_TITLE_KEY, built.updateTitle),
      bodyKey: NC_STATE_SUMMARY_BODY_KEY,
      textParams: {
        summaryText: built.text,
        summaryCount: String(title?.count ?? built.count),
        summarySection: built.section,
        ...(title !== null
          ? {
              offlineCount: String(title.offlineCount),
              onlineCount: String(title.onlineCount),
            }
          : {}),
        ...built.updateTitle?.params,
      },
      textCount: title?.count ?? built.count,
      data: {
        stateSummary: true,
        groupWindow: true,
        windowStartMs: input.openedAt,
        windowEndMs: input.nowMs,
        [GROUP_WINDOW_MEMBER_IDS]: input.entries.map((entry) => entry.id).toSorted(),
      },
    },
  }
}

/** Every device the burst names, once: in danger when any row about it tells of one. */
function listedDevicesOf(entries: readonly NcOutboxEntry[]): readonly NcListedDevice[] {
  const danger = new Map<number, boolean>()
  for (const entry of entries) {
    const inDanger = isSafetyRow(entry) || isAlarmIntrusionRow(entry)
    const own = entry.payload.subject.systemEvent?.deviceId ?? entry.deviceId
    for (const deviceId of [own, ...camerasOfRow(entry)]) {
      if (deviceId === NC_SYSTEM_DEVICE_ID) continue
      danger.set(deviceId, danger.get(deviceId) === true || inDanger)
    }
  }
  return [...danger].map(([deviceId, inDanger]) =>
    inDanger ? { deviceId, danger: true as const } : { deviceId },
  )
}

/** The same burst drawn: its state sections, then what is in none of them under the rule's name. */
export function groupWindowBlocks(
  input: GroupWindowSummaryInput,
): NotificationListBlock[] | undefined {
  const { items, orphans } = itemsOf(input)
  const rows = orphans.map(({ row }) => row)
  return stateSummaryBlocks({
    texts: input.texts,
    nowMs: input.nowMs,
    sections: summaryOf(items).sections,
    ...(input.silencedCount !== undefined ? { silencedCount: input.silencedCount } : {}),
    ...(input.resolveName !== undefined ? { resolveName: input.resolveName } : {}),
    ...(rows.length > 0 ? { rest: { title: input.rule.name, count: rows.length, rows } } : {}),
  })
}

/** Payload key listing the held outbox ids a summary already folded. */
export const GROUP_WINDOW_MEMBER_IDS = 'groupedMemberIds'

export function groupWindowRecordId(ruleId: string, targetId: string, openedAt: number): string {
  return `group-window:${ruleId}:${targetId}:${String(openedAt)}`
}

/** Held row ids frozen on a summary, or `null` when this row is not one. */
export function groupWindowMemberIds(
  data: Readonly<Record<string, unknown>> | undefined,
): readonly string[] | null {
  if (data === undefined) return null
  const raw = data[GROUP_WINDOW_MEMBER_IDS]
  if (!Array.isArray(raw)) return null
  const ids: string[] = []
  for (const item of raw) {
    if (typeof item !== 'string') return null
    ids.push(item)
  }
  return ids.length === 0 ? null : ids
}

interface BurstText {
  readonly text: string
  readonly count: number
  readonly section: string
  /** The kind of each thing listed: a message that lists several updates counts as many. */
  readonly kinds: readonly string[]
  /** The title, when updates are all it is about. */
  readonly updateTitle?: NcUpdateTitle
}

function burstText(input: GroupWindowSummaryInput): BurstText | null {
  const { items, orphans } = itemsOf(input)
  const summary = summaryOf(items)
  const words =
    summary.itemCount === 0
      ? null
      : stateSummaryText({
          texts: input.texts,
          summary,
          nowMs: input.nowMs,
          ...(input.resolveName !== undefined ? { resolveName: input.resolveName } : {}),
        })
  const body = words === null ? '' : recoveryOnly(items) ? linesOnly(words) : words.text
  const extra = orphans.map(({ line }) => `• ${line}`).join('\n')
  const listed = [body, extra].filter((part) => part.length > 0).join('\n')
  const text = withSilencedNote(input.texts, listed, input.silencedCount)
  const count = summary.itemCount + orphans.length
  if (listed.length === 0 || count === 0) return null
  // Kinds with no state-summary section (alerts) have no section title: the
  // burst is named after its rule, never left as an empty `": 2"`.
  const titles = words?.sections.map((part) => part.title).join(', ') ?? ''
  const section = titles.length > 0 ? titles : input.rule.name
  const kinds = [...items.map(({ subject }) => subject.kind), ...orphans.map(({ kind }) => kind)]
  const updateTitle = orphans.length === 0 ? words?.updateTitle : undefined
  return { text, count, section, kinds, ...(updateTitle !== undefined ? { updateTitle } : {}) }
}

function linesOnly(words: { readonly sections: readonly { readonly body: string }[] }): string {
  return words.sections
    .map((part) => part.body)
    .filter((body) => body.length > 0)
    .join('\n')
}

function recoveryOnly(items: readonly NcStateItem[]): boolean {
  return (
    items.length > 0 &&
    items.every((item) => item.update === undefined && isRecoveryKind(item.subject.kind))
  )
}

function isRecoveryKind(kind: NcSystemEventKind): boolean {
  return NC_SYSTEM_EVENT_CLASS_SPECS.some((spec) => spec.recovery.some((edge) => edge === kind))
}

/** How a member that is in no state section is marked: what went wrong is said first. */
function toneOf({ kind, data }: NcSystemEventSubject): NotificationListTone {
  if (isRecoveryKind(kind)) return 'success'
  const severity = data['severity']
  if (severity === 'critical' || severity === 'error') return 'danger'
  if (severity === 'warning') return 'warning'
  return NC_SYSTEM_EVENT_CLASS_SPECS.some((spec) => spec.bad.some((edge) => edge === kind))
    ? 'danger'
    : 'info'
}

function summaryOf(items: readonly NcStateItem[]): NcStateSummary {
  const sections: NcStateSectionResult[] = []
  for (const id of NC_STATE_SUMMARY_SECTION_IDS) {
    const own = items.filter((item) => item.section === id)
    if (own.length === 0) continue
    sections.push({ id, status: 'read', items: own })
  }
  return {
    sections,
    itemCount: items.length,
    unavailableCount: 0,
    dropped: {},
    excludedGroups: [],
  }
}

/** A member that is in no state section: its words, and the row they are drawn as. */
interface Orphan {
  readonly kind: string
  readonly line: string
  readonly row: NotificationListRow
}

function itemsOf(input: GroupWindowSummaryInput): {
  readonly items: readonly NcStateItem[]
  readonly orphans: readonly Orphan[]
} {
  const items: NcStateItem[] = []
  const updates: BurstUpdate[] = []
  const orphans: Orphan[] = []
  for (const entry of input.entries) {
    const system = entry.payload.subject.systemEvent
    if (system === undefined) {
      const line = plainLine(entry)
      orphans.push({ kind: '', line, row: sentenceRow(undefined, line) })
      continue
    }
    const section = sectionOfKind(system.kind)
    const params = system.textParams ?? {}
    const facts = system.updates ?? queuedUpdate(system, section)
    if (facts !== undefined) {
      updates.push(...facts.map((update) => ({ ...update, subject: subjectOf(entry) })))
      continue
    }
    const lineKey = lineKeyOf(system.kind, params, system.bodyKey)
    if (section === undefined) {
      const label: Readonly<Record<string, string>> =
        system.deviceId === undefined
          ? {}
          : {
              deviceLabel: frozenDeviceLabel(
                system.deviceId,
                system.deviceType,
                params['deviceName'],
                input.texts.language,
                params['deviceParentName'],
                input.resolveName?.(system.deviceId),
              ),
            }
      const line = withNotAnswering({
        texts: input.texts,
        body: input.texts.text({ key: lineKey, vars: { ...params, ...label } }),
        kind: system.kind,
        devices: system.notAnswering,
        atMs: entry.payload.subject.timestamp,
      })
      const name =
        system.deviceId === undefined
          ? undefined
          : frozenDeviceParts(
              {
                deviceId: system.deviceId,
                deviceType: undefined,
                frozenName: params['deviceName'],
                currentName: input.resolveName?.(system.deviceId),
              },
              input.texts.language,
            ).name
      orphans.push({
        kind: system.kind,
        line,
        row: withRowDevice(sentenceRow(name, line, toneOf(system)), system.deviceId),
      })
      continue
    }
    items.push({
      section,
      subject: subjectOf(entry),
      lineKey,
      params,
      since: entry.payload.subject.timestamp,
    })
  }
  // No `since`: a failure of this burst happened now.
  const listed = latestUpdates(updates).map(
    ({ subject, ...update }): NcStateItem => ({
      section: update.part === 'addon' ? 'addon-updates' : 'updates',
      subject,
      params: subject.textParams ?? {},
      update,
    }),
  )
  return { items: [...items, ...listed], orphans }
}

interface BurstUpdate extends NcUpdateFact {
  readonly subject: NcSystemEventSubject
}

/** An available update queued before its facts were frozen: read from the words of its row. */
function queuedUpdate(
  system: NcSystemEventSubject,
  section: NcStateSectionId | undefined,
): readonly NcUpdateFact[] | undefined {
  if (section !== 'updates' && section !== 'addon-updates') return undefined
  const params = system.textParams ?? {}
  const own = system.nodeId ?? 'hub'
  const nodeOf = (id: string): { readonly id: string; readonly name: string } => ({
    id,
    name: (id === own ? params['nodeName'] : undefined) ?? id,
  })
  const packages = system.kind === 'addon-update-available' ? updatePackages(system.data) : []
  if (packages.length > 0) {
    return packages.map(({ nodeId, packageName, currentVersion, latestVersion }) =>
      updateOfState(
        { kind: system.kind, packageName, params: { ...params, currentVersion, latestVersion } },
        nodeOf(nodeId ?? own),
      ),
    )
  }
  if (params['latestVersion'] === undefined) return undefined
  return [updateOfState({ ...system, params }, nodeOf(own))]
}

function plainLine(entry: NcOutboxEntry): string {
  const subject = entry.payload.subject
  return subject.label ?? subject.className
}

function sectionOfKind(kind: NcSystemEventKind): NcStateSectionId | undefined {
  return NC_STATE_SUMMARY_SECTION_IDS.find((id) => sectionKinds(id).some((edge) => edge === kind))
}

function lineKeyOf(
  kind: NcSystemEventKind,
  params: Readonly<Record<string, string>>,
  bodyKey: string | undefined,
): string {
  if (kind === 'device-offline') return 'summary.line.device-offline'
  if (kind === 'device-online') return 'summary.line.device-online'
  if (kind === 'device-disabled') return 'summary.line.device-disabled'
  if (kind === 'stream-offline') {
    return params['profile'] !== undefined
      ? 'summary.line.stream-offline.profiled'
      : 'summary.line.stream-offline'
  }
  if (kind === 'detection-blind') return 'summary.line.detection-blind'
  if (kind === 'node-offline') return 'summary.line.node-offline'
  if (kind === 'node-inference-unavailable') return 'summary.line.node-inference-unavailable'
  if (kind === 'node-decode-failed') return 'summary.line.node-decode-failed'
  if (kind === 'addon-crash-loop') return 'summary.line.addon-crash-loop'
  // The row is the panel's: only this line says WHICH lock.
  if (kind === 'alarm-lock-failed' && params['deviceName'] !== undefined) {
    return 'system.alarm-lock-failed.title'
  }
  return bodyKey ?? 'summary.line.device-offline'
}

function subjectOf(entry: NcOutboxEntry): NcSystemEventSubject {
  const system = entry.payload.subject.systemEvent
  if (system === undefined) {
    return {
      kind: 'device-offline',
      subject: `device:${String(entry.deviceId)}`,
      data: {},
    }
  }
  return {
    kind: system.kind,
    subject: system.subject,
    ...(system.titleKey !== undefined ? { titleKey: system.titleKey } : {}),
    ...(system.bodyKey !== undefined ? { bodyKey: system.bodyKey } : {}),
    ...(system.textParams !== undefined ? { textParams: system.textParams } : {}),
    ...(system.textCount !== undefined ? { textCount: system.textCount } : {}),
    ...(system.deviceId !== undefined
      ? { deviceId: system.deviceId }
      : { deviceId: entry.deviceId }),
    ...(system.deviceType !== undefined ? { deviceType: system.deviceType } : {}),
    ...(system.nodeId !== undefined ? { nodeId: system.nodeId } : {}),
    data: { ...system.data },
  }
}

function summaryKind(input: GroupWindowSummaryInput): NcSystemEventKind {
  for (const entry of input.entries) {
    const kind = entry.payload.subject.systemEvent?.kind
    if (kind !== undefined) return kind
  }
  return input.rule.conditions.systemEvent?.kinds[0] ?? 'device-online'
}
