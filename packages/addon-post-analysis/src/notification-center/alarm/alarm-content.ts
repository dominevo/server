/**
 * What an alarm message DRAWS when it is expanded (planning#1550): one or two sections of rows, in
 * the calendar look, built from the same facts its text is composed from.
 *
 * | Message | Drawn |
 * | --- | --- |
 * | arm refused | what is open, then what does not answer |
 * | arming, armed | what does not answer, what is skipped and why, then what is active |
 * | entry delay, triggered | what set it off and when, then what followed |
 *
 * Every other alarm message, and one with nothing to list (a trigger pressed by hand), has no
 * content. A coverage with no finite list (every device, no rule) is a SENTENCE, never a zero.
 *
 * An arm, an exit delay and a refusal say in their text what they draw: closed they get the lines of
 * any list, and opened their text is not shown over it, as long as the phone draws all of it. Why a
 * device is skipped is only drawn, so a text of the operator's own keeps the drawing under it. An intrusion says a sentence of its own.
 *
 * Nothing here can hold a message back: a draft the judge refuses, or a build that threw, is a
 * named line and the row goes out with its title and its full text.
 */
import {
  type AlarmArmMode,
  DRAWN_WIDTH,
  type DrawnBlock,
  drawListPart,
  drawnTextLines,
  errMsg,
  fitNotificationList,
  type IScopedLogger,
  judgeNotificationContent,
  NOTIFICATION_CONTENT_PAGED_MAX_ROWS,
  type NcAlarmSkipReason,
  notificationBlocksClosed,
  type NotificationClosedLines,
  type NotificationContentDraft,
  type NotificationContentInk,
  type NotificationContentNode,
  type NotificationListRow,
  type NotificationListTone,
  notificationDrawingFits,
} from '@dominevo/types'
import { ncClockText } from '../clock-text.js'
import { closedMoreWords, type NcDrawnMessage } from '../drawn-content.js'
import type { NcRuleFireRef } from '../rule-engine.js'
import { localizedSensorState } from '../sensor-state-label.js'
import type { NcTextCatalog } from '../text-catalog.js'
import type { NcAlarmModeCoverage, NcDeviceNameLookup } from './alarm-mode-coverage.js'
import { notAnsweringValue } from './alarm-not-answering-text.js'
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

interface AlarmSection {
  /** The head its record and its collection are bound under. */
  readonly head: string
  readonly title: string
  readonly rows: readonly NotificationListRow[]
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
  /** The message's text lists what is drawn and adds nothing to it. */
  readonly saysAll: boolean
  /** The rows say what no text of the message does: why each device is skipped. */
  readonly saysMore?: boolean
}

/** What is drawn of an alarm message, or undefined when it has none or none could be made. */
export function alarmContentOf(
  logger: IScopedLogger,
  panelDeviceId: number,
  input: NcAlarmContentInput,
): NcDrawnMessage | undefined {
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
    const { draft, whole } = draftOf(drawing)
    const verdict = judgeNotificationContent(draft)
    if (!verdict.ok) return refused(verdict.reason, verdict.detail)
    // What is cut or left out of the drawing is still in the text, which then stays in sight.
    const closed = drawing.saysAll && whole ? closedOf(drawing, input.texts) : undefined
    return {
      content: verdict.content,
      ...(closed !== undefined ? { closed } : {}),
      ...(drawing.saysMore === true || !whole ? { besideBody: true } : {}),
    }
  } catch (err) {
    return refused('build-failed', errMsg(err))
  }
}

/** The closed lines of any list, made of the same rows. */
function closedOf(
  { sections, sentence }: AlarmDrawing,
  texts: NcTextCatalog,
): NotificationClosedLines | undefined {
  const list = fitNotificationList({
    kind: 'list',
    sections: [
      ...sections.map(({ title, rows }) => ({ title, rows: [...rows] })),
      ...(sentence !== undefined
        ? [{ rows: [{ title: sentence.text, remark: true as const }] }]
        : []),
    ],
  })
  return list === undefined ? undefined : notificationBlocksClosed([list], closedMoreWords(texts))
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
      return {
        sections: [openSection(transition.blocking ?? [], texts), silentSection(input)],
        ...(transition.refusalId === undefined
          ? {}
          : { sentence: { text: texts.text({ key: 'alarm.content.armAnyway' }), ink: 'muted' } }),
        saysAll: true,
      }
    case 'alarm-arming':
    case 'alarm-armed':
      return transition.mode === undefined
        ? null
        : coverageDrawing(input, input.coverage(transition.mode))
    case 'alarm-pending':
    case 'alarm-triggered':
      return transition.source === undefined
        ? null
        : { sections: [incidentSection(input, transition.source)], saysAll: false }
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
      title: device.name,
      tone: 'warning' as const,
      value: openingWord(texts, device.state),
    })),
  }
}

/** What does not answer (D1311), with its last known state. */
function silentSection({ transition, texts, timeZone }: NcAlarmContentInput): AlarmSection {
  return {
    head: 'silent',
    title: texts.text({ key: 'alarm.content.notAnswering' }),
    rows: (transition.notAnswering ?? []).map((device) => ({
      title: device.name,
      tone: 'warning' as const,
      value: notAnsweringValue({ texts, atMs: transition.at, timeZone }, device),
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
  const skipped = new Map<number, NotificationListRow>()
  const skip = (deviceId: number, tone: NotificationListTone, key: string): void => {
    if (skipped.has(deviceId)) return
    skipped.set(deviceId, { title: name(deviceId), tone, value: texts.text({ key }) })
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
  // Skipped because it is offline, and drawn as not answering with its last state: once is enough.
  const drawnSilent = new Set((input.transition.notAnswering ?? []).map((d) => d.deviceId))
  const offline = new Set(
    coverage.skippedDevices.filter((d) => d.reason === 'offline').map((d) => d.deviceId),
  )
  const bypassed = new Set(input.bypassed())
  const drawnSkipped = [...skipped].flatMap(([deviceId, row]) =>
    drawnSilent.has(deviceId) && offline.has(deviceId) && !bypassed.has(deviceId) ? [] : [row],
  )
  const sentence =
    active.length > 0 ? undefined : coverageSentence(coverage, skipped.size > 0, texts)
  return {
    sections: [
      silentSection(input),
      {
        head: 'skipped',
        title: texts.text({ key: 'alarm.content.skipped' }),
        rows: drawnSkipped,
      },
      {
        head: 'active',
        title: texts.text({ key: 'alarm.content.active' }),
        rows: active.map((deviceId) => ({ title: name(deviceId), tone: 'success' as const })),
      },
    ],
    ...(sentence !== undefined ? { sentence } : {}),
    saysAll: true,
    saysMore: skipped.size > 0,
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
      title: name(deviceId),
      tone: 'danger' as const,
      value: ncClockText(texts.language, at, input.timeZone),
    })),
    more: followers.length >= NC_ALARM_INCIDENT_MAX_FOLLOWERS,
  }
}

/** The parts with as many rows a page as the phone has room for: past it, it drops the pagers. */
function partsOf({ sections, sentence }: AlarmDrawing): {
  readonly parts: readonly DrawnBlock[]
  readonly fits: boolean
} {
  const drawn = (limit: number): readonly DrawnBlock[] =>
    sections.map((section) =>
      drawListPart(
        { ...section, count: `${section.rows.length}${section.more === true ? '+' : ''}` },
        isListed(section) ? limit : null,
      ),
    )
  const said = sentence === undefined ? [] : [{ points: SENTENCE_POINTS, paged: false }]
  const most = sections.filter(isListed).length > 1 ? ROWS_PER_PAGE_OF_TWO : ROWS_PER_PAGE
  for (let limit = most; limit >= 1; limit -= 1) {
    const parts = drawn(limit)
    if (notificationDrawingFits([...parts, ...said])) return { parts, fits: true }
  }
  return { parts: drawn(1), fits: false }
}

function draftOf(drawing: AlarmDrawing): {
  readonly draft: NotificationContentDraft
  /** The phone shows every row and every word. */
  readonly whole: boolean
} {
  const { sentence } = drawing
  const { parts, fits } = partsOf(drawing)
  const saidWhole =
    sentence === undefined ||
    drawnTextLines(sentence.text, 'm', DRAWN_WIDTH.large) <= SENTENCE_LINES
  const draft: NotificationContentDraft = {
    tree: {
      kind: 'column',
      // Wider than inside a section, so a heading belongs to the list under it.
      space: 'xl',
      pad: 'l',
      children: [
        ...parts.map((part) => part.node),
        ...(sentence !== undefined ? [SENTENCE_NODE] : []),
      ],
    },
    data: {
      records: {
        ...Object.assign({}, ...parts.map((part) => part.records)),
        ...(sentence !== undefined
          ? {
              coverage: {
                text: { t: 'text' as const, v: sentence.text },
                ink: { t: 'ink' as const, v: sentence.ink },
              },
            }
          : {}),
      },
      collections: Object.assign({}, ...parts.map((part) => part.collections)),
    },
  }
  return { draft, whole: fits && saidWhole && parts.every((part) => part.whole) }
}

const SENTENCE_LINES = 4
const SENTENCE_POINTS = SENTENCE_LINES * 17

const SENTENCE_NODE: NotificationContentNode = {
  kind: 'text',
  bind: 'coverage.text',
  inkBind: 'coverage.ink',
  size: 'm',
  lines: SENTENCE_LINES,
}
