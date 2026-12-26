/**
 * An opened notification never shows the same rows twice, once as text and once drawn
 * (planning#1607). Every message of the hub that sends a content goes out here as in production:
 * when its body says rows of the content, it must say so (`closed`, the `rep` of the push), so the
 * phone leaves the body out. And only then: a drawing that is cut never hides the text it is cut
 * from. The last case reads the sources: a new file that makes a drawing is red until its message
 * is listed here.
 *
 * Disarm: drop the `rowDrawing(…)` of the centre's own rows, or the `bodyRepeatsContent` of a
 * producer -> its case is red.
 */
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  makeInMemoryRecords,
  NcRuleInputSchema,
  type NcRule,
  NcRuleSchema,
  NotificationContentSchema,
  type Notification,
  type NotificationRaiseInput,
  type Target,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import {
  episodeRow,
  itemRow,
  MOVIE_ID,
  SERIES_ID,
} from '../../packages/addon-media-library/src/notifications/__tests__/support.js'
import { readyMessage } from '../../packages/addon-media-library/src/notifications/ready-message.js'
import { makeRecordingLogger } from '../../packages/addon-post-analysis/src/pipeline-analytics/__tests__/boot-analytics.js'
import {
  ASK_ADDON,
  type AskWorld,
  makeAskWorld,
  stamped,
} from '../../packages/addon-post-analysis/src/notification-center/__tests__/support/ask-world.js'
import { alarmContentOf } from '../../packages/addon-post-analysis/src/notification-center/alarm/alarm-content.js'
import {
  buildArmAnnouncement,
  buildArmingAnnouncement,
  buildArmRefusedAnnouncement,
  type NcAlarmModeCoverage,
  type NcArmAnnouncementText,
} from '../../packages/addon-post-analysis/src/notification-center/alarm/alarm-mode-coverage.js'
import type { NcAlarmTransition } from '../../packages/addon-post-analysis/src/notification-center/alarm/alarm-transitions.js'
import {
  drawnContent,
  type NcRowDrawing,
  rowDrawing,
} from '../../packages/addon-post-analysis/src/notification-center/drawn-content.js'
import { reportFixture } from '../../packages/addon-post-analysis/src/notification-center/device-report/__tests__/history-fake.js'
import { buildDeviceReportOutboxInputs } from '../../packages/addon-post-analysis/src/notification-center/device-report/device-report-delivery.js'
import { incomingFromAlarmTransition } from '../../packages/addon-post-analysis/src/notification-center/event-intake.js'
import {
  groupWindowBlocks,
  groupWindowSubject,
} from '../../packages/addon-post-analysis/src/notification-center/group-window-summary.js'
import type {
  NcOutboxEnqueueInput,
  NcOutboxEntry,
} from '../../packages/addon-post-analysis/src/notification-center/outbox.js'
import {
  NC_SYSTEM_DEVICE_ID,
  type NcRuleFireRef,
  type NcSystemEventSubject,
} from '../../packages/addon-post-analysis/src/notification-center/rule-engine.js'
import { NcTextCatalog } from '../../packages/addon-post-analysis/src/notification-center/text-catalog.js'
import type { TimelapseTrackInterval } from '../../packages/addon-post-analysis/src/notification-center/timelapse/dense-ranges.js'
import { countDetections } from '../../packages/addon-post-analysis/src/notification-center/timelapse/detection-counts.js'
import { detectionMoments } from '../../packages/addon-post-analysis/src/notification-center/timelapse/detection-moments.js'
import { footageCoverage } from '../../packages/addon-post-analysis/src/notification-center/timelapse/footage-coverage.js'
import { buildTimelapseOutboxInputs } from '../../packages/addon-post-analysis/src/notification-center/timelapse/timelapse-delivery.js'
import {
  type NcUpdateFact,
  updateBlocks,
} from '../../packages/addon-post-analysis/src/notification-center/update-list.js'
import { reminderNotification } from '../../packages/system/src/builtins/calendars/calendar-reminder-engine.js'
import {
  DAY,
  digestBodyRow,
  digestWorld,
  HOUR,
  W0,
} from '../../packages/system/src/builtins/calendars/__tests__/support/digest-world.js'
import {
  createGroupMagicCodeService,
  groupMagicCodeRecordKinds,
} from '../../packages/system/src/builtins/core-notifier/group-magic-code.js'
import { groupPostRecordKinds } from '../../packages/system/src/builtins/core-notifier/group-post-records.js'
import { GroupPostStore } from '../../packages/system/src/builtins/core-notifier/group-post-store.js'
import { createNotificationGroupsProvider } from '../../packages/system/src/builtins/core-notifier/group-posts-provider.js'
import { GroupSendLimiter } from '../../packages/system/src/builtins/core-notifier/group-send-limiter.js'
import { closedNotificationOf } from '../../packages/system/src/builtins/personal-devices/push/closed-notification.js'
import { shrinkingSteps } from '../../packages/system/src/builtins/personal-devices/push/push-payload.js'
import {
  armedAroundMuted,
  type CentreSent,
  refusedArm,
  scheduledSummary,
} from './support/centre-world.js'

const texts = new NcTextCatalog({ language: 'en' })
const NAMES: Readonly<Record<number, string>> = { 1: 'Barn door', 2: 'Attic window', 3: 'Cellar' }
const nameOf = (id: number): string => NAMES[id] ?? `Sensor ${String(id)}`

/** What a phone gets, and every text its content draws. */
interface Sent {
  readonly notification: Pick<Notification, 'title' | 'body' | 'content' | 'closed'>
  readonly drawn: readonly string[]
}

async function sentBy(world: AskWorld): Promise<Sent> {
  await world.outbox.drainOnce()
  await world.outbox.idle()
  const notification = world.sends[0]?.notification
  if (notification === undefined) throw new Error('nothing was sent')
  const found = world.index.lookup((notification.content ?? '').replace('content/', ''), 'ann')
  const kept =
    found.ok && found.record.contentId !== undefined
      ? await world.store.getContent(found.record.contentId)
      : null
  const json = kept === null ? '' : (await world.store.readContent(kept)).toString('utf8')
  return { notification, drawn: textsOf(json) }
}

/** What the rows of a content say; their headings and counts name them, and are no row. */
function textsOf(json: string): readonly string[] {
  if (json === '') return []
  const { data } = NotificationContentSchema.parse(JSON.parse(json))
  return [...Object.values(data.records), ...Object.values(data.collections).flat()].flatMap(
    (fields) =>
      Object.entries(fields)
        .filter(([name]) => name !== 'title' && name !== 'count')
        .map(([, field]) => String(field.v))
        .filter((text) => text.length > 3),
  )
}

/** The lines of a body that are a drawn text again, its bullet and its hour aside. */
function repeated({ notification, drawn }: Sent): readonly string[] {
  return notification.body.split('\n').filter((line) => {
    const said = line.replace(
      /^[\u2022\s-]*(\d\d?:\d\d( [AP]M)?(\u2013\d\d?:\d\d( [AP]M)?)?\s+)?/,
      '',
    )
    return drawn.some((text) => said.startsWith(text))
  })
}

async function raised(input: NotificationRaiseInput): Promise<Sent> {
  const world = makeAskWorld()
  const recipients = [{ kind: 'target' as const, targetId: 'phone-ann' }]
  // Sent at once, whatever the day of the example.
  const { notBefore: _notBefore, notAfter: _notAfter, ...rest } = input
  const { results } = await world.provider.raise(stamped({ ...rest, recipients }, ASK_ADDON))
  expect(results).toMatchObject([{ status: 'queued' }])
  return sentBy(world)
}

function rowOf(system: NcSystemEventSubject, drawing: NcRowDrawing): NcOutboxEnqueueInput {
  return {
    ruleId: 'rule-1',
    targetId: 'phone-ann',
    deviceId: NC_SYSTEM_DEVICE_ID,
    recordKind: 'system-event',
    recordId: 'ev-1',
    payload: {
      ruleName: 'Rule',
      delivery: 'system-event',
      priority: 3,
      media: 'none',
      ...drawing,
      subject: {
        deviceId: NC_SYSTEM_DEVICE_ID,
        className: 'system',
        zones: [],
        timestamp: 1_000,
        systemEvent: system,
      },
    },
  }
}

/** A message only the centre itself can queue, with what its row was given to draw. */
async function fromCentre(send: () => Promise<CentreSent>): Promise<Sent> {
  const { notification, content, draws } = await send()
  return draws
    ? { notification: { ...notification, content }, drawn: textsOf(content) }
    : { notification, drawn: [] }
}

async function queued(
  system: NcSystemEventSubject,
  drawing: NcRowDrawing,
  worded: NcTextCatalog = texts,
): Promise<Sent> {
  const world = makeAskWorld(undefined, undefined, { texts: worded })
  await world.outbox.enqueue([rowOf(system, drawing)])
  return sentBy(world)
}

const COVERAGE: NcAlarmModeCoverage = {
  mode: 'away',
  ruleCount: 1,
  allDevices: false,
  allDevicesExcept: [],
  deviceIds: [1, 2, 3, 4, 5, 6],
  skippedDevices: [{ deviceId: 2, reason: 'muted' }],
}
const AT = Date.UTC(2027, 0, 4, 22, 4)
const FIRE: NcRuleFireRef = {
  ruleId: 'r',
  ruleName: 'Night watch',
  deviceId: 1,
  recordId: 'rec',
  timestamp: AT,
}

async function alarm(
  transition: Omit<NcAlarmTransition, 'state' | 'previous' | 'mode' | 'at'>,
  body?: NcArmAnnouncementText,
  coverage = COVERAGE,
  bypassed: readonly number[] = [],
  worded?: NcTextCatalog,
): Promise<Sent> {
  const whole: NcAlarmTransition = {
    ...transition,
    state: 'arming',
    previous: 'disarmed',
    mode: 'away',
    at: AT,
  }
  const drawn = alarmContentOf(makeRecordingLogger([]), 9, {
    transition: whole,
    coverage: () => coverage,
    bypassed: () => bypassed,
    name: nameOf,
    texts,
  })
  const system = incomingFromAlarmTransition({
    transition: whole,
    panelDeviceId: 9,
    lookup: () => undefined,
    ...(body === undefined ? {} : { body }),
  }).subject.systemEvent
  if (system === undefined) throw new Error('no message')
  return queued(system, rowDrawing(drawn ?? {}), worded)
}

const blocking = [1, 2].map((deviceId) => ({ deviceId, name: nameOf(deviceId), state: 'open' }))
const refusedNames = blocking.map(({ name }) => name)

const update = (over: Partial<NcUpdateFact>): NcUpdateFact => ({
  nodeId: 'hub',
  nodeName: 'Main',
  part: 'addon',
  packageName: '@dominevo/addon-ai',
  fromVersion: '1.0.0',
  toVersion: '1.1.0',
  outcome: 'installed',
  ...over,
})

function updates(bodyKey: string, facts: readonly NcUpdateFact[]): Promise<Sent> {
  const system: NcSystemEventSubject = {
    kind: 'addon-updated',
    subject: 'x',
    titleKey: 'system.server-updated.title',
    bodyKey,
    textParams: { packageName: '@dominevo/addon-ai', nodeName: 'Main', toVersion: '1.1.0' },
    updates: facts,
    data: {},
  }
  const drawing = drawnContent({
    logger: makeRecordingLogger([]),
    texts,
    meta: {},
    blocks: () => updateBlocks(texts, facts),
  })
  return queued(system, rowDrawing(drawing ?? {}))
}

const RULE: NcRule = NcRuleSchema.parse({
  ...NcRuleInputSchema.parse({
    name: 'Alerts',
    delivery: 'system-event',
    conditions: { systemEvent: { kinds: ['alert-critical'] } },
    targets: [{ targetId: 'phone-ann' }],
  }),
  id: 'rule-1',
  createdBy: 'admin',
  createdAt: 1,
  updatedAt: 1,
})

function burst(alert = 'The recording disk is full'): Promise<Sent> {
  const systems: readonly NcSystemEventSubject[] = [
    {
      kind: 'device-offline',
      subject: 'device:1',
      bodyKey: 'system.device-offline.body',
      textParams: { deviceName: 'Barn door' },
      deviceId: 1,
      data: {},
    },
    {
      kind: 'alert-critical',
      subject: 'alert:disk',
      bodyKey: 'system.alert-critical.body',
      textParams: { message: alert },
      data: { severity: 'critical' },
    },
  ]
  const entries = systems.map(
    (system, at): NcOutboxEntry => ({
      ...rowOf(system, {}),
      id: `row-${String(at)}`,
      status: 'pending',
      attempts: 0,
      nextAttemptAt: 0,
      createdAt: 1,
      updatedAt: 1,
    }),
  )
  const input = { rule: RULE, entries, texts, nowMs: 2_000, openedAt: 1_000, targetId: 't' }
  const system = groupWindowSubject(input)?.systemEvent
  if (system === undefined) throw new Error('nothing to say')
  const drawing = drawnContent({
    logger: makeRecordingLogger([]),
    texts,
    meta: {},
    blocks: () => groupWindowBlocks(input),
  })
  return queued(system, rowDrawing(drawing ?? {}))
}

async function digest(title = 'Dentist'): Promise<Sent> {
  const w = await digestWorld()
  await w.store.create('r1', digestBodyRow())
  const event = (id: string, title: string, from: number) => ({
    id,
    calendarId: 'work',
    title,
    startMs: from,
    endMs: from + HOUR,
  })
  w.events = [event('e', title, W0 + 3 * HOUR), event('f', 'Bins', W0 + 2 * DAY)]
  await w.producer().tick()
  const input = w.raised[0]
  if (input === undefined) throw new Error('no digest')
  return raised(input)
}

const reminder = (title = 'Dentist'): Promise<Sent> =>
  raised(
    reminderNotification(
      'k',
      {
        userId: 'ann',
        calendarId: 'work',
        eventId: 'e',
        eventKey: 'e',
        occurrenceStartMs: W0,
        dueMs: W0,
        state: 'planned',
        title,
        startMs: W0,
        endMs: W0 + HOUR,
        allDay: false,
        location: 'High street',
        absentReads: 0,
        updatedAt: 1,
      },
      [{ kind: 'target', targetId: 'phone-ann' }],
      W0,
      'UTC',
      () => '#112233',
    ),
  )

const NIGHT: readonly TimelapseTrackInterval[] = [
  { className: 'person', firstSeen: AT + HOUR, lastSeen: AT + HOUR + 18_000 },
  { className: 'animal', firstSeen: AT + 2 * HOUR, lastSeen: AT + 2 * HOUR + 6_000 },
]

/** The video of a night, as its render queues it. */
async function timelapse(tracks = NIGHT, body?: string): Promise<Sent> {
  const world = makeAskWorld()
  const window = { startMs: AT, endMs: AT + 9 * HOUR }
  await world.outbox.enqueue(
    buildTimelapseOutboxInputs({
      texts,
      logger: makeRecordingLogger([]),
      ruleId: 'rule-1',
      ruleName: 'Night',
      deviceId: 7,
      deviceName: 'Garden',
      window,
      timezone: 'UTC',
      targets: [{ targetId: 'phone-ann' }],
      priority: 3,
      coverage: footageCoverage([window], window.startMs, window.endMs),
      exportId: 'e',
      denseRanges: 0,
      generatedAt: window.endMs,
      detections: countDetections({ tracks }),
      moments: detectionMoments({ tracks }),
      ...(body === undefined ? {} : { template: { body } }),
    }),
  )
  return sentBy(world)
}

/** The energy of a day, as its rule queues it. */
async function energy(body?: string): Promise<Sent> {
  const world = makeAskWorld()
  await world.outbox.enqueue(
    buildDeviceReportOutboxInputs({
      texts,
      logger: makeRecordingLogger([]),
      ruleId: 'rule-1',
      ruleName: 'Energy',
      deviceId: 7,
      deviceName: 'Hybrid',
      scheduleWindow: { startMs: AT, endMs: AT + HOUR },
      windowHours: 24,
      report: reportFixture(),
      previous: reportFixture(),
      timezone: 'UTC',
      targets: [{ targetId: 'phone-ann' }],
      priority: 3,
      ...(body === undefined ? {} : { template: { body } }),
    }),
  )
  return sentBy(world)
}

/** A zone that filled, as its rule queues it; `debugTools` is the switch of its target. */
async function occupancy(body?: string, debugTools = false): Promise<Sent> {
  const world = makeAskWorld()
  await world.outbox.enqueue([
    {
      ruleId: 'rule-1',
      targetId: 'phone-ann',
      deviceId: 7,
      recordKind: 'device-event',
      recordId: 'occ:7',
      payload: {
        ruleName: 'Yard',
        delivery: 'device-event',
        priority: 3,
        media: 'none',
        ...(body === undefined ? {} : { template: { body } }),
        ...(debugTools ? { targetSettings: { debugTools } } : {}),
        subject: {
          deviceId: 7,
          className: 'vehicle',
          zones: [],
          timestamp: AT,
          occupancy: {
            zone: 'Yard',
            className: 'vehicle',
            count: 2,
            capacity: 3,
            occupied: true,
            previousCount: 1,
            previousSinceMs: AT - 3 * HOUR,
            ...(debugTools ? { debug: { confirmSeconds: 20, members: [], op: '>=' } } : {}),
          },
        },
      },
    },
  ])
  return sentBy(world)
}

const film = itemRow({ id: MOVIE_ID, kind: 'movie', title: 'The Keeper', overview: 'He returns.' })
const series = itemRow({ id: SERIES_ID, kind: 'series', title: 'North Coast', filePath: null })
function media(title: Parameters<typeof readyMessage>[0]): Promise<Sent> {
  // Who may still see the subject is asked of the library, which is not here.
  const { subject: _subject, ...message } = readyMessage(title, 'en')
  return raised({
    ...message,
    occurrenceKey: 'ready:1',
    recipients: [],
    category: 'media',
  })
}

const LIST: NonNullable<NotificationRaiseInput['blocks']> = [
  { kind: 'list', sections: [{ rows: [{ title: 'Barn door' }, { title: 'Attic window' }] }] },
]

/** A post into a group, as the group hands it to its members. */
async function post(body: string): Promise<Sent> {
  const memory = makeInMemoryRecords('core-notifier', { now: () => 1_000 })
  await memory.records.declare(groupPostRecordKinds)
  await memory.records.declare(groupMagicCodeRecordKinds)
  const group: Target = {
    id: 'grp-1',
    name: 'Home',
    kind: 'group',
    addonId: 'core-notifier',
    enabled: true,
    config: { members: [{ targetId: 'phone-ann' }] },
  }
  const logger = makeRecordingLogger([])
  const handed: Notification[] = []
  const none = { ok: false, reason: 'no-image' } as const
  const provider = createNotificationGroupsProvider({
    keepContent: async () => ({ ok: true }),
    moreWords: async () => ({
      text: 'and {{count}} more',
      closed: (left) => (left === null ? 'and more' : `and ${String(left)} more`),
    }),
    ownerActive: async () => true,
    groups: { getById: async () => group, list: async () => [group] },
    deliver: async (_groupId, notification) => {
      handed.push(notification)
      return { groupId: 'grp-1', outcomes: [], refs: [] }
    },
    posts: GroupPostStore.of(memory.records),
    limiter: new GroupSendLimiter({ burst: 5, refillMs: 60_000 }),
    senderLimiter: new GroupSendLimiter({ burst: 5, refillMs: 60_000 }),
    images: {
      requestUpload: async () => none,
      importUrl: async () => none,
      setImage: async () => none,
      setCrop: async () => none,
      clear: async () => ({ ok: true, image: null }),
      release: async () => undefined,
      reconcile: async () => undefined,
    },
    codes: createGroupMagicCodeService(memory.records, {
      groups: { getById: async () => group },
      now: () => 1,
      logger,
    }),
    artifacts: {
      importUrl: async () => {
        throw new Error('no image is posted')
      },
      setOwned: async () => ({ committed: [], deleted: 0, skipped: [] }),
    },
    now: () => 5_000,
    newId: () => 'post-1',
    logger,
  })
  await provider.post({
    groupId: 'grp-1',
    message: { title: 'Open', body, blocks: LIST },
    caller: { userId: 'root', isAdmin: true },
  })
  const [notification] = handed
  if (notification === undefined) throw new Error('nothing was delivered')
  return { notification, drawn: ['Barn door', 'Attic window'] }
}

/**
 * `list`: the hub's text is the drawing in words. `facts`: it says the same facts in one line of
 * its own. `own`: it says more. `undrawn`: text alone.
 */
type Says = 'list' | 'facts' | 'own' | 'undrawn'
const PRODUCERS: ReadonlyArray<readonly [name: string, says: Says, send: () => Promise<Sent>]> = [
  [
    'alarm: arming',
    'list',
    () => alarm({ kind: 'alarm-arming' }, buildArmingAnnouncement(COVERAGE, 30, nameOf)),
  ],
  [
    'alarm: armed',
    'list',
    () => alarm({ kind: 'alarm-armed' }, buildArmAnnouncement(COVERAGE, nameOf)),
  ],
  [
    'alarm: armed around an open one',
    'list',
    () =>
      alarm({ kind: 'alarm-armed' }, buildArmAnnouncement(COVERAGE, nameOf, [1]), COVERAGE, [1]),
  ],
  [
    'alarm: refused',
    'list',
    () =>
      alarm(
        { kind: 'alarm-arm-refused', blocking, refusalId: 'r:1' },
        buildArmRefusedAnnouncement('away', refusedNames, true),
      ),
  ],
  ['alarm: entry delay', 'own', () => alarm({ kind: 'alarm-pending', source: FIRE })],
  ['alarm: triggered', 'own', () => alarm({ kind: 'alarm-triggered', source: FIRE })],
  ['updates: a list', 'list', () => updates('system.server-updated.body.list', [update({})])],
  [
    'updates: a sentence',
    'undrawn',
    () => updates('system.node-updating.body.plain', [update({ outcome: 'updating' })]),
  ],
  ['a burst', 'list', () => burst()],
  ['a scheduled summary, from the centre', 'list', () => fromCentre(scheduledSummary)],
  ['alarm: refused, from the centre', 'list', () => fromCentre(() => refusedArm())],
  ['timelapse: a night', 'facts', () => timelapse()],
  ['timelapse: a quiet night', 'undrawn', () => timelapse([])],
  ['timelapse: words of the rule', 'own', () => timelapse(NIGHT, 'Good morning')],
  ['energy summary: a day', 'list', () => energy()],
  ['energy summary: words of the rule', 'own', () => energy('Made {{produced}}')],
  ['occupancy: a zone that filled', 'facts', () => occupancy()],
  ['occupancy: with the debug tools', 'facts', () => occupancy(undefined, true)],
  ['occupancy: words of the rule', 'own', () => occupancy('A car came in')],
  ['calendar: digest', 'list', () => digest()],
  ['calendar: reminder', 'facts', () => reminder()],
  ['media: a film', 'list', () => media({ kind: 'movie', row: film, minutes: 90 })],
  [
    'media: episodes',
    'list',
    () =>
      media({
        kind: 'series',
        row: series,
        episodes: Array.from({ length: 8 }, (_, i) => ({
          row: episodeRow(1, i + 1, `Fog ${String(i)}`),
          season: 1,
          episode: i + 1,
          minutes: 48,
        })),
      }),
  ],
  [
    'an addon: blocks with no words',
    'list',
    () => raised({ occurrenceKey: 'k', recipients: [], title: 'Open', body: '', blocks: LIST }),
  ],
  [
    'an addon: blocks beside its words',
    'own',
    () =>
      raised({
        occurrenceKey: 'k',
        recipients: [],
        title: 'Open',
        body: 'Shut them before the rain',
        blocks: LIST,
      }),
  ],
  ['a group post: blocks with no words', 'list', () => post('')],
  ['a group post: blocks beside its words', 'own', () => post('Shut them before the rain')],
]

const NC = 'packages/addon-post-analysis/src/notification-center'
const SYSTEM = 'packages/system/src/builtins'
/**
 * Every source that makes, judges or closes a drawing. A new one: add its message to PRODUCERS,
 * then its file here.
 */
const SOURCES: readonly string[] = [
  'packages/addon-media-library/src/notifications/ready-message.ts',
  `${NC}/alarm/alarm-content.ts`,
  `${NC}/content-freeze.ts`,
  `${NC}/device-report/device-report-content.ts`,
  `${NC}/drawn-content.ts`,
  `${NC}/group-window-summary.ts`,
  `${NC}/occupancy-content.ts`,
  `${NC}/occupancy-debug.ts`,
  `${NC}/raise/keep-content.ts`,
  `${NC}/raise/provider.ts`,
  `${NC}/state-summary/state-summary-blocks.ts`,
  `${NC}/timelapse/timelapse-content.ts`,
  `${NC}/update-list.ts`,
  `${SYSTEM}/calendars/calendar-blocks.ts`,
  `${SYSTEM}/calendars/calendar-reminder-engine.ts`,
  `${SYSTEM}/calendars/digest/digest-text.ts`,
  `${SYSTEM}/core-notifier/group-posts-provider.ts`,
]
const DRAWS =
  /\b(fitNotificationList|judgeNotificationContent|judgeNotificationBlocks|notificationBlocksClosed|NotificationContentDraft|Notification(List|Figures|Steps)?Blocks?)\b/

describe('the body of a message that draws a content', () => {
  it.each(PRODUCERS)('%s', async (_name, says, send) => {
    const sent = await send()
    const { body, content, closed } = sent.notification
    expect(body).not.toBe('')
    if (says === 'undrawn') {
      expect(content).toBeUndefined()
      return
    }
    expect(sent.drawn.length).toBeGreaterThan(0)
    if (says === 'list' || says === 'facts') {
      // The words are there twice, so the message has to say it; nothing is cut in its closed lines.
      expect(closed?.body.split('\n').length).toBeLessThanOrEqual(4)
      expect(closed?.body).not.toMatch(/\u2026$/)
      // Proof that a repeated row is seen here, so the other branch would see one too.
      expect(repeated(sent).length > 0).toBe(says === 'list')
    } else {
      expect(repeated(sent)).toEqual([])
      expect(closed).toBeUndefined()
    }
  })

  it('is judged here for every source that makes a drawing', () => {
    const root = resolve(import.meta.dirname, '../..')
    const files = execFileSync(
      'git',
      ['ls-files', 'packages/*/src/*.ts', 'server/backend/src/*.ts'],
      {
        cwd: root,
        encoding: 'utf8',
        maxBuffer: 32 * 1024 * 1024,
      },
    )
      .split('\n')
      .filter(
        (file) => file !== '' && !/__tests__|\.spec\.|generated|^packages\/types\//.test(file),
      )
    const read = (file: string): string => readFileSync(resolve(root, file), 'utf8')
    const drawing = files.filter((file) => DRAWS.test(read(file)) && !file.endsWith('/outbox.ts'))
    expect(drawing.toSorted()).toEqual(SOURCES.toSorted())
  }, 60_000)
})

/** 200 and 191 characters, and an event nobody would call short. */
const REASON =
  'The package could not be unpacked because the disk is full, and the temporary folder could not be emptied before the third attempt was stopped by the hub, which went back to the version it had before it.'
const DISK =
  'The recording disk of the second node has less than two gigabytes left, so the oldest recordings of every camera on it are being removed ahead of the days that were set for them, until it is so'
const LONG_EVENT = `Quarterly review of the shared budget, ${'with the whole planning group and the guests of the other two offices, '.repeat(2)}and lunch`

/** What the app of a phone is handed, before it is sealed. */
function pushTo(appVersion: string, { notification }: Sent) {
  const { title, body, closed } = notification
  const whole: Notification = {
    format: 'text',
    priority: 3,
    title: title ?? '',
    body,
    content: 'content/dlv_Aa0Bb1Cc2Dd3Ee4Ff5Gg6H',
    ...(closed === undefined ? {} : { closed }),
  }
  const [step] = shrinkingSteps(closedNotificationOf(whole, { platform: 'ios', appVersion }))
  if (step === undefined) throw new Error('no push')
  return { title: step.plain.tit, body: step.plain.bdy, repeats: step.plain.rep }
}

const failed = (detail: string): Promise<Sent> =>
  updates('system.update-failed.body.list', [
    update({ outcome: 'failed', failure: { reason: 'stopped', detail } }),
  ])

describe('a text that is longer than its drawing', () => {
  it.each<readonly [string, string, (words: string) => Promise<Sent>]>([
    ['the reason of a failed update', REASON, failed],
    ['a disk alert in a burst', DISK, (words) => burst(words)],
    ['a long event of the digest', LONG_EVENT, (words) => digest(words)],
    ['a long event of a reminder', LONG_EVENT, (words) => reminder(words)],
  ])('is all in the push, on an app that draws and on an older one: %s', async (_name, words, send) => {
    expect(words.length).toBeGreaterThan(180)
    const sent = await send(words)
    expect(sent.drawn.length).toBeGreaterThan(0)
    for (const version of ['0.1.222', '0.1.221']) {
      const push = pushTo(version, sent)
      // A reminder has the event for its title, which every phone shows whole.
      expect(`${push.title}\n${push.body}`, version).toContain(words)
      expect(push.repeats, version).toBeUndefined()
    }
    // The same message with short words: closed lines for the app that draws, and only for it.
    const short = await send('Short')
    expect(pushTo('0.1.222', short).repeats).toBe(1)
    const { title, body } = short.notification
    expect(pushTo('0.1.221', short)).toEqual({ title, body, repeats: undefined })
  })

  it('is not hidden by a list whose rows did not all travel', async () => {
    const rows = Array.from({ length: 1000 }, (_, i) => ({ title: `Barn door ${String(i + 1)}` }))
    const sent = await raised({
      occurrenceKey: 'k',
      recipients: [],
      title: 'Open',
      body: '',
      blocks: [{ kind: 'list', sections: [{ title: 'Doors', count: 1000, rows }] }],
    })
    // The last page of the drawing, and the last line of the text, both say how many are left out.
    expect(sent.drawn.at(-1)).toBe('and 800 more')
    expect(sent.notification.body).toMatch(/\nand \d+ more$/)
    const { title, body } = sent.notification
    expect(pushTo('0.1.222', sent)).toEqual({ title, body, repeats: undefined })
  })
})

describe("an alarm text of the operator's own", () => {
  const worded = (key: string, text: string): NcTextCatalog =>
    new NcTextCatalog({ language: 'en', overrides: { en: { [key]: text } } })
  const armed = (own: NcTextCatalog): Promise<Sent> =>
    alarm({ kind: 'alarm-armed' }, buildArmAnnouncement(COVERAGE, nameOf), COVERAGE, [], own)

  // Sent by a rule, through the centre itself: nothing here hands the row its drawing.
  it('that a rule sends keeps why one is skipped, drawn under it', async () => {
    const sent = await fromCentre(() =>
      armedAroundMuted({ 'alarm.arm.body.devicesSkipped': 'Good night. Watching {{names}}' }),
    )
    expect(sent.notification.body).toMatch(/^Good night\. Watching/)
    expect(sent.drawn).toContain('Cellar')
    expect(sent.notification.closed).toBeUndefined()
  })

  it.each([
    ['rule', 'Home'],
    ['mode', 'Away'],
    // It has no value on an alarm, and is still not the list.
    ['ruleName', ''],
  ])('that is only {{%s}} is his, and no list takes its place', async (name, said) => {
    const sent = await fromCentre(() => refusedArm({ 'alarm.armRefused.body.hint': `{{${name}}}` }))
    expect(sent.notification.body).toBe(said)
    expect(sent.notification.closed).toBeUndefined()
  })

  it('that lists the devices among other words keeps why one is skipped, drawn under it', async () => {
    const sent = await armed(
      worded('alarm.arm.body.devicesSkipped', 'Good night. Watching {{names}}'),
    )
    expect(sent.notification.body).toMatch(/^Good night\. Watching/)
    expect(sent.notification.content).toBeDefined()
    expect(sent.drawn).toContain('muted')
    expect(sent.notification.closed).toBeUndefined()
  })

  it('that lists them when none is skipped is not said twice', async () => {
    const none: NcAlarmModeCoverage = { ...COVERAGE, skippedDevices: [] }
    const sent = await alarm(
      { kind: 'alarm-armed' },
      buildArmAnnouncement(none, nameOf),
      none,
      [],
      worded('alarm.arm.body.devices', 'Good night. Watching {{names}}'),
    )
    expect(sent.notification.content).toBeUndefined()
  })
})
