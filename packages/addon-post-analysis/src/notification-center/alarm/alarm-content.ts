/**
 * What an alarm message DRAWS when it is expanded (planning#1550): one or two sections of rows, in
 * the calendar look, built from the same facts its text is composed from.
 *
 * | Message | Drawn |
 * | --- | --- |
 * | arm refused | what is open |
 * | arming, armed | what is skipped and why, then what is active |
 * | entry delay, triggered | what set it off and when, then what followed |
 *
 * Every other alarm message, and one with nothing to list (a trigger pressed by hand), has no
 * content. A coverage with no finite list (every device, no rule) is a SENTENCE, never a zero.
 *
 * Nothing here can hold a message back: a draft the judge refuses, or a build that threw, is a
 * named line and the row goes out with its title and its full text.
 */
import {
  type AlarmArmMode,
  errMsg,
  type IScopedLogger,
  type JudgedNotificationContent,
  judgeNotificationContent,
  NOTIFICATION_CONTENT_PAGED_MAX_ROWS,
  type NcAlarmSkipReason,
  type NotificationContentDraft,
  type NotificationContentInk,
  type NotificationContentNode,
} from '@dominevo/types'
import { ncClockText } from '../clock-text.js'
import type { NcRuleFireRef } from '../rule-engine.js'
import { localizedSensorState } from '../sensor-state-label.js'
import type { NcTextCatalog } from '../text-catalog.js'
import type { NcAlarmModeCoverage, NcDeviceNameLookup } from './alarm-mode-coverage.js'
import {
  NC_ALARM_INCIDENT_MAX_FOLLOWERS,
  type NcAlarmBlockingDevice,
  type NcAlarmTransition,
} from './alarm-transitions.js'

/** Rows per page: a message with one section, and one that also shows a second. */
const ROWS_PER_PAGE = 6
const ROWS_PER_PAGE_OF_TWO = 4

const SKIP_REASON_KEYS: Readonly<Record<NcAlarmSkipReason, string>> = {
  muted: 'alarm.content.reason.muted',
  offline: 'alarm.content.reason.offline',
  'detection-off': 'alarm.content.reason.detectionOff',
}

/** What the drawing reads, all of it resolved by the caller at the transition. */
export interface NcAlarmContentInput {
  readonly transition: NcAlarmTransition
  /** The coverage of the transition's mode; asked only for an arm or an exit delay. */
  readonly coverage: (mode: AlarmArmMode) => NcAlarmModeCoverage
  /** The devices this arm leaves out because they were open when it was confirmed. */
  readonly bypassed: () => readonly number[]
  readonly name: NcDeviceNameLookup
  readonly texts: NcTextCatalog
  /** The host's own zone when absent, as in the message's text. */
  readonly timeZone?: string
}

interface AlarmRow {
  readonly name: string
  readonly dot: NotificationContentInk
  readonly note: string
}

interface AlarmSection {
  /** The head its record and its collection are bound under. */
  readonly head: string
  readonly title: string
  readonly rows: readonly AlarmRow[]
  /** The rows are not all there is: the count reads "N+". */
  readonly more?: boolean
}

interface AlarmSentence {
  readonly text: string
  readonly ink: NotificationContentInk
}

interface AlarmDrawing {
  readonly sections: readonly AlarmSection[]
  readonly sentence?: AlarmSentence
}

/** The judged content of an alarm message, or undefined when it has none or none could be made. */
export function alarmContentOf(
  logger: IScopedLogger,
  panelDeviceId: number,
  input: NcAlarmContentInput,
): JudgedNotificationContent | undefined {
  const refused = (reason: string, detail: string | undefined): undefined => {
    logger.warn('alarm content refused: the message goes with title and full text', {
      tags: { deviceId: panelDeviceId },
      meta: { kind: input.transition.kind, reason, ...(detail !== undefined ? { detail } : {}) },
    })
    return undefined
  }
  try {
    const drawing = alarmDrawing(input)
    if (drawing === null) return undefined
    for (const section of drawing.sections.filter((candidate) => !isListed(candidate))) {
      logger.warn('alarm content list left out: too many rows, its heading and count are drawn', {
        tags: { deviceId: panelDeviceId },
        meta: { kind: input.transition.kind, section: section.head, rows: section.rows.length },
      })
    }
    const verdict = judgeNotificationContent(draftOf(drawing))
    return verdict.ok ? verdict.content : refused(verdict.reason, verdict.detail)
  } catch (err) {
    return refused('build-failed', errMsg(err))
  }
}

/** Whether a section's rows are drawn; one over the bound of a paged list is a heading and a count. */
function isListed(section: AlarmSection): boolean {
  return section.rows.length <= NOTIFICATION_CONTENT_PAGED_MAX_ROWS
}

/** The drawing of a transition, empty sections left out; null for a message that has none. */
function alarmDrawing(input: NcAlarmContentInput): AlarmDrawing | null {
  const drawing = drawingOf(input)
  if (drawing === null) return null
  const sections = drawing.sections.filter((section) => section.rows.length > 0)
  if (sections.length === 0 && drawing.sentence === undefined) return null
  return { ...drawing, sections }
}

function drawingOf(input: NcAlarmContentInput): AlarmDrawing | null {
  const { transition, texts } = input
  switch (transition.kind) {
    case 'alarm-arm-refused':
      return { sections: [openSection(transition.blocking ?? [], texts)] }
    case 'alarm-arming':
    case 'alarm-armed':
      return transition.mode === undefined
        ? null
        : coverageDrawing(input, input.coverage(transition.mode))
    case 'alarm-pending':
    case 'alarm-triggered':
      return transition.source === undefined
        ? null
        : { sections: [incidentSection(input, transition.source)] }
    default:
      return null
  }
}

function openSection(
  blocking: readonly NcAlarmBlockingDevice[],
  texts: NcTextCatalog,
): AlarmSection {
  return {
    head: 'open',
    title: texts.text({ key: 'alarm.content.open' }),
    rows: blocking.map((device) => ({
      name: device.name,
      dot: 'warning',
      note: openingWord(texts, device.state),
    })),
  }
}

/** The word of an opening that refused an arm. One without a word of its own is still open. */
function openingWord(texts: NcTextCatalog, state: string): string {
  return (
    localizedSensorState(texts, state, undefined) ||
    localizedSensorState(texts, state, 'lock') ||
    texts.text({ key: 'alarm.content.reason.open' })
  )
}

/** What is not watched, each device once with why, then what is. */
function coverageDrawing(input: NcAlarmContentInput, coverage: NcAlarmModeCoverage): AlarmDrawing {
  const { name, texts } = input
  const skipped = new Map<number, AlarmRow>()
  const skip = (deviceId: number, dot: NotificationContentInk, key: string): void => {
    if (skipped.has(deviceId)) return
    skipped.set(deviceId, { name: name(deviceId), dot, note: texts.text({ key }) })
  }
  for (const id of input.bypassed()) skip(id, 'warning', 'alarm.content.reason.wasOpen')
  for (const device of coverage.skippedDevices) {
    skip(device.deviceId, 'muted', SKIP_REASON_KEYS[device.reason])
  }
  for (const id of coverage.allDevicesExcept) skip(id, 'muted', 'alarm.content.reason.excluded')
  // Every device is covered: there is no finite list, and the ids the rules name are a subset.
  const active = coverage.allDevices
    ? []
    : coverage.deviceIds.filter((deviceId) => !skipped.has(deviceId))
  const sentence =
    active.length > 0 ? undefined : coverageSentence(coverage, skipped.size > 0, texts)
  return {
    sections: [
      {
        head: 'skipped',
        title: texts.text({ key: 'alarm.content.skipped' }),
        rows: [...skipped.values()],
      },
      {
        head: 'active',
        title: texts.text({ key: 'alarm.content.active' }),
        rows: active.map((deviceId) => ({ name: name(deviceId), dot: 'success', note: '' })),
      },
    ],
    ...(sentence !== undefined ? { sentence } : {}),
  }
}

/** The one sentence of a coverage that has no active device to list. */
function coverageSentence(
  coverage: NcAlarmModeCoverage,
  someSkipped: boolean,
  texts: NcTextCatalog,
): AlarmSentence {
  const say = (key: string, ink: NotificationContentInk): AlarmSentence => ({
    text: texts.text({ key }),
    ink,
  })
  if (coverage.ruleCount === 0) return say('alarm.content.uncovered', 'warning')
  if (coverage.allDevices) {
    return someSkipped
      ? say('alarm.content.allDevicesExcept', 'foreground')
      : say('alarm.content.allDevices', 'foreground')
  }
  return coverage.deviceIds.length === 0
    ? say('alarm.content.noDevices', 'warning')
    : say('alarm.content.allSkipped', 'warning')
}

/**
 * What set the alarm off first, then what joined it while the entry delay ran. One row per device,
 * at its first time: two subjects on one camera are one device. An incident that reached its
 * follower limit may have lost some, so its count is "N+".
 */
function incidentSection(input: NcAlarmContentInput, source: NcRuleFireRef): AlarmSection {
  const { transition, texts, name } = input
  const pending = transition.kind === 'alarm-pending'
  const followers = transition.followers ?? []
  const firstTimes = new Map<number, number>()
  for (const ref of [source, ...followers]) {
    // The sensor when the match was about one, else the camera.
    const deviceId = ref.sourceDeviceId ?? ref.deviceId
    firstTimes.set(deviceId, Math.min(firstTimes.get(deviceId) ?? ref.timestamp, ref.timestamp))
  }
  return {
    head: 'incident',
    title: texts.text({
      key: pending ? 'alarm.content.startedBy' : 'alarm.content.triggeredBy',
    }),
    rows: [...firstTimes].map(([deviceId, at]) => ({
      name: name(deviceId),
      dot: 'danger',
      note: ncClockText(texts.language, at, input.timeZone),
    })),
    more: followers.length >= NC_ALARM_INCIDENT_MAX_FOLLOWERS,
  }
}

function draftOf(drawing: AlarmDrawing): NotificationContentDraft {
  const { sections, sentence } = drawing
  const listed = sections.filter(isListed)
  const limit = listed.length > 1 ? ROWS_PER_PAGE_OF_TWO : ROWS_PER_PAGE
  return {
    tree: {
      kind: 'column',
      // Wider than inside a section, so a heading belongs to the list under it.
      space: 'xl',
      pad: 'l',
      children: [
        ...sections.map((section) => sectionNode(section, limit)),
        ...(sentence !== undefined ? [sentenceNode()] : []),
      ],
    },
    data: {
      records: {
        ...Object.fromEntries(
          sections.map(({ head, title, rows, more }) => [
            head,
            {
              title: { t: 'text' as const, v: title },
              count: { t: 'text' as const, v: `${rows.length}${more === true ? '+' : ''}` },
            },
          ]),
        ),
        ...(sentence !== undefined
          ? {
              coverage: {
                text: { t: 'text' as const, v: sentence.text },
                ink: { t: 'ink' as const, v: sentence.ink },
              },
            }
          : {}),
      },
      collections: Object.fromEntries(
        listed.map(({ head, rows }) => [
          `${head}.items`,
          rows.map((row) => ({
            name: { t: 'text' as const, v: row.name },
            dot: { t: 'ink' as const, v: row.dot },
            note: { t: 'text' as const, v: row.note },
          })),
        ]),
      ),
    },
  }
}

function sentenceNode(): NotificationContentNode {
  return { kind: 'text', bind: 'coverage.text', inkBind: 'coverage.ink', size: 'm', lines: 3 }
}

/** A heading (title and count) and its paged list, when it has one. */
function sectionNode(section: AlarmSection, limit: number): NotificationContentNode {
  const { head } = section
  const heading: NotificationContentNode = {
    kind: 'row',
    space: 'm',
    align: 'center',
    children: [
      { kind: 'text', bind: `${head}.title`, size: 's', ink: 'muted', grow: true },
      { kind: 'text', bind: `${head}.count`, size: 's', ink: 'muted' },
    ],
  }
  return {
    kind: 'column',
    space: 'm',
    children: isListed(section) ? [heading, pagedList(head, limit)] : [heading],
  }
}

function pagedList(head: string, limit: number): NotificationContentNode {
  return {
    kind: 'list',
    of: `${head}.items`,
    axis: 'column',
    space: 'm',
    limit,
    divided: true,
    paged: true,
    item: {
      kind: 'row',
      space: 'm',
      align: 'center',
      children: [
        { kind: 'column', fillBind: '$.dot', shape: 'circle', pad: 's', children: [] },
        { kind: 'text', bind: '$.name', size: 'm', grow: true },
        { kind: 'text', bind: '$.note', size: 's', ink: 'muted' },
      ],
    },
    // What a renderer without the pager draws in the last slot of the first page.
    overflow: { kind: 'text', bind: '$.moreText', size: 's', ink: 'muted' },
  }
}
