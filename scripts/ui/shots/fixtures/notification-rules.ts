/**
 * System → Notifications → Rules (`/notifications?tab=rules`): a zone
 * detection rule and a doorbell (sensor) rule, so the rule editor's media
 * section (`&rule=<id>&editTab=notification`) renders for both kinds — the
 * picture selector, the trigger-zone flag, GIF / clip, and a sensor's linked
 * cameras. Rules of every kind carry tags (D1054) — a summary, a timelapse and
 * an energy summary beside the event rules — and one does not, so the All
 * view's Type column, the tag filter and the by-tag grouping render.
 */
import {
  DEVICE_REPORT_EVERYONE_KIND_ID,
  deviceReportKinds,
} from '../../../../packages/addon-post-analysis/src/notification-center/rule-source/device-report-kinds.js'
import { defineFixtures } from './_define'
import { notificationInstanceHandlers } from './_notification-instances'
import { tagHandlers } from './_tags'
import { NOW } from './_time'

const TARGET = 'ntfy-family'

function rule(id: string, name: string, extra: Record<string, unknown>): Record<string, unknown> {
  return {
    id,
    name,
    enabled: true,
    targets: [{ targetId: TARGET }],
    throttle: { cooldownSec: 60, scope: 'rule-device' },
    priority: 3,
    createdBy: 'admin',
    createdAt: NOW - 86_400_000,
    updatedAt: NOW - 3_600_000,
    disabledTargetIds: [],
    ...extra,
  }
}

// The weather station the "only while it rains" gate reads (planning#1145).
const STATION = {
  id: 9100,
  stableId: 'weather-station-9100',
  addonId: 'provider-ecowitt',
  type: 'weather-station',
  name: 'Garden weather station',
  location: 'Garden',
  disabled: false,
  parentDeviceId: null,
  role: null,
  online: true,
  probed: true,
  features: [],
  isCamera: false,
  config: {},
  secretConfigPaths: [],
  metadata: { manufacturer: 'Example', model: 'weather-1' },
}

const SCHEDULE = {
  windows: [{ days: [1, 2, 3, 4, 5], startMinute: 0, endMinute: 420 }],
  timezone: 'Europe/Rome',
}

const PRODUCER_BASE = {
  enabled: true,
  targets: [{ targetId: TARGET }],
  priority: 3,
  createdBy: 'admin',
  createdAt: NOW - 86_400_000,
  updatedAt: NOW - 3_600_000,
  readOnly: false,
}

const SUMMARY = {
  ...PRODUCER_BASE,
  id: 'sum-night',
  name: 'Overnight digest',
  deviceIds: [],
  window: { kind: 'schedule', schedule: SCHEDULE },
  maxTiles: 9,
  maxAiImages: 6,
  rank: 'importance',
  barrierSeconds: 120,
  captions: 'none',
  deliverEmpty: false,
  tags: ['Night'],
}

const TIMELAPSE = {
  ...PRODUCER_BASE,
  id: 'tl-garden',
  name: 'Garden timelapse',
  deviceIds: [101],
  schedule: SCHEDULE,
  cadenceSec: 30,
  framerate: 12,
  previewMode: 'image',
  tags: ['Garden'],
}

// The rules of the apps (planning#1504): the calendar digest and the reminders each person has.
const DIGEST_CONFIG = {
  calendars: ['family'],
  horizonDays: 7,
  deliverEmpty: false,
  priority: 3,
  schedule: { ...SCHEDULE, windows: [{ days: [1, 2, 3, 4, 5], startMinute: 419, endMinute: 420 }] },
  targetIds: [TARGET],
}
const APP_RULE_BASE = {
  addonId: 'calendars',
  enabled: true,
  ownerUserId: 'anna',
  ownerName: 'Anna',
  rev: 1,
  targets: { kind: 'ids', ids: [TARGET] },
  createdAt: NOW - 86_400_000,
  updatedAt: NOW - 3_600_000,
}
const APP_RULES = [
  {
    ...APP_RULE_BASE,
    id: 'cal-week',
    kindId: 'digest',
    name: 'Week ahead',
    config: DIGEST_CONFIG,
    summary: '07:00 · next 7 days · 1 calendar',
    lastSentAt: NOW - 5 * 3_600_000,
  },
  {
    ...APP_RULE_BASE,
    id: 'reminders:anna',
    kindId: 'reminders',
    name: 'Event reminders',
    config: { destinationIds: [] },
    targets: { kind: 'ids', ids: [] },
    summary: '2 calendars followed',
  },
]
/** The energy summary, with the kinds and the form the notification centre really offers. */
const ENERGY_RULE = {
  ...APP_RULE_BASE,
  id: 'dr-energy',
  addonId: 'pipeline-analytics',
  kindId: DEVICE_REPORT_EVERYONE_KIND_ID,
  name: 'House energy',
  ownerUserId: null,
  ownerName: undefined,
  config: {
    deviceId: '9001',
    cap: 'energy-system',
    preset: 'energy-summary',
    windowHours: 24,
    attachChart: true,
    priority: 3,
    // The end of the one-minute window is when it sends: 07:00.
    schedule: {
      windows: [{ days: [0, 1, 2, 3, 4, 5, 6], startMinute: 419, endMinute: 420 }],
      timezone: 'Europe/Rome',
    },
    targetIds: [TARGET],
    tags: ['Energy'],
  },
  summary: 'Inverter · 07:00 · last 24 hours',
  lastSentAt: NOW - 5 * 3_600_000,
}
const ENERGY_SOURCE = {
  addonId: 'pipeline-analytics',
  status: 'ok',
  kinds: deviceReportKinds('en'),
}
const APP_RULE_SOURCES = {
  sources: [
    {
      addonId: 'calendars',
      status: 'ok',
      kinds: [
        {
          kindId: 'digest',
          label: 'Calendar digest',
          description: 'The upcoming events of the chosen calendars, sent at fixed times.',
          icon: 'calendar-days',
          level: 'personal',
          cardinality: 'many',
          canCreate: true,
          canTest: false,
          defaults: { ...DIGEST_CONFIG, calendars: [], targetIds: [] },
          defaultDelivery: { keepInFrontMin: 0 },
          form: {
            sections: [
              {
                id: 'what',
                title: 'What to send',
                fields: [
                  {
                    type: 'multiselect',
                    key: 'calendars',
                    label: 'Calendars',
                    description: 'None chosen: every calendar you can see.',
                    options: [
                      { value: 'family', label: 'Family' },
                      { value: 'waste', label: 'Waste collection' },
                    ],
                  },
                  { type: 'number', key: 'horizonDays', label: 'Days ahead', min: 1, max: 14 },
                  { type: 'boolean', key: 'deliverEmpty', label: 'Send also when nothing is on' },
                ],
              },
              {
                id: 'when',
                title: 'When and where',
                fields: [
                  { type: 'schedule', key: 'schedule', label: 'Send at', mode: 'times' },
                  { type: 'notification-target-multiselect', key: 'targetIds', label: 'Send to' },
                  { type: 'number', key: 'priority', label: 'Priority', min: 1, max: 5 },
                ],
              },
            ],
          },
        },
        {
          kindId: 'reminders',
          label: 'Event reminders',
          icon: 'bell',
          level: 'personal',
          cardinality: 'one-per-person',
          canCreate: false,
          canTest: false,
          defaults: {},
          form: {
            sections: [
              {
                id: 'reminders',
                title: 'Event reminders',
                fields: [
                  {
                    type: 'notification-target-multiselect',
                    key: 'destinationIds',
                    label: 'Send to',
                  },
                ],
              },
            ],
          },
        },
      ],
    },
    ENERGY_SOURCE,
  ],
  targetOptions: [{ id: TARGET, label: 'Family phones', kindId: 'ntfy' }],
}
// A digest the calendars cannot take: read-only, with its reason.
const DIGEST_LEFT = {
  ...PRODUCER_BASE,
  id: 'cal-old',
  name: 'Old digest',
  schedule: SCHEDULE,
  readOnly: true,
  notMoved: 'its owner no longer exists',
}

// What `nc.getRuleStatus` answers for the garage dwell rule (planning#1145): one sensor held,
// one owed behind a closed gate, one notified, one never read.
const DWELL_STATUS = {
  kind: 'dwell',
  at: NOW,
  state: 'raised',
  afterSec: 600,
  repeatEverySec: 900,
  maxRepeats: 3,
  scope: 'named',
  truncated: false,
  gate: { deviceReading: { deviceId: 9100, verdict: false, value: 0, unit: 'mm/h' } },
  sensors: [
    {
      sensorId: 9201,
      sensorKind: 'contact',
      lastReadAt: NOW - 4_000,
      lastReadFailed: false,
      phase: 'holding',
      since: NOW - 7 * 60_000,
      dueAt: NOW + 3 * 60_000,
    },
    {
      sensorId: 9202,
      sensorKind: 'contact',
      lastReadAt: NOW - 4_000,
      lastReadFailed: false,
      phase: 'owed',
      since: NOW - 25 * 60_000,
      dueAt: NOW - 15 * 60_000,
      gateEpoch: 0,
      blockedBy: 'gate-false',
    },
    {
      sensorId: 9203,
      sensorKind: 'contact',
      lastReadAt: NOW - 4_000,
      lastReadFailed: false,
      phase: 'notified',
      since: NOW - 50 * 60_000,
      firedCount: 1,
      lastFiredAt: NOW - 40 * 60_000,
      nextRepeatAt: NOW + 5 * 60_000,
      gateFalseSince: null,
      reopensAt: null,
      notifyOnEnd: true,
    },
    {
      sensorId: 9204,
      sensorKind: 'contact',
      lastReadAt: null,
      lastReadFailed: false,
      phase: 'unknown',
      reason: 'not-read',
    },
  ],
}

export default defineFixtures({
  area: 'notification-rules',
  description: 'Rule editor media section: a zone detection rule and a doorbell rule',
  handlers: {
    'notificationRules.getTemplateCatalog': { vars: [], defaults: [] },
    'deviceManager.search': {
      items: [],
      total: 0,
      nextCursor: null,
      compatibleTotal: 0,
      fleetTotal: 0,
      hiddenIncompatible: 0,
    },
    'deviceManager.listDeviceIdsByCaps': [],
    'deviceManager.listAll': [STATION],
    'deviceManager.getWireableFields': {
      caps: [
        {
          cap: 'weather',
          fields: [
            { path: 'rainRate', kind: 'number', quantity: 'precipitation-rate' },
            { path: 'temperature', kind: 'number', quantity: 'temperature' },
            { path: 'condition', kind: 'string' },
          ],
        },
      ],
    },
    'userManagement.listUsers': [],
    'notificationRules.listRules': {
      rules: [
        rule('rule-door', 'Person at the door', {
          delivery: 'immediate',
          tags: ['Garden', 'Night'],
          actions: {
            onTrigger: ['internal:siren'],
            buttons: [
              { id: 'open', label: 'Open gate', actionId: 'internal:gate', icon: 'unlock' },
            ],
          },
          // Devices 201/203/206 sit in the areas fixture; 999 was deleted — it shows as a removable "removed" row.
          conditions: {
            classes: ['person'],
            zones: { ids: ['zone-door'] },
            devices: [201, 203, 206, 999],
          },
          // A window from sunset to sunrise + 30 min, with its clock fallback beside it (planning#1059).
          schedule: {
            windows: [
              {
                days: [1, 2, 3, 4, 5],
                startMinute: 1200,
                endMinute: 390,
                between: {
                  from: { kind: 'sun', event: 'sunset', offsetMin: 0 },
                  to: { kind: 'sun', event: 'sunrise', offsetMin: 30 },
                },
              },
            ],
            timezone: 'Europe/Rome',
          },
          media: { image: 'clean', gif: true },
        }),
        // A schedule that is only a season / holiday clause, stored over the all-day window (planning#1137).
        rule('rule-holiday', 'Door open, working days only', {
          delivery: 'device-event',
          conditions: { sensorKinds: ['door'] },
          schedule: {
            windows: [{ days: [0, 1, 2, 3, 4, 5, 6], startMinute: 0, endMinute: 1440 }],
            timezone: 'Europe/Rome',
            modes: { holiday: false },
          },
          media: { image: 'clean' },
        }),
        // A window over the whole day: it ends at 24:00, shown as 00:00 to 00:00 (planning#1137).
        rule('rule-allday', 'Motion, any time of day', {
          delivery: 'device-event',
          conditions: { sensorKinds: ['motion'] },
          schedule: {
            windows: [{ days: [1, 2, 3, 4, 5], startMinute: 0, endMinute: 1440 }],
            timezone: 'Europe/Rome',
          },
          media: { image: 'clean' },
        }),
        rule('rule-bell', 'Doorbell pressed', {
          delivery: 'device-event',
          tags: ['Garden'],
          conditions: { sensorKinds: ['doorbell'] },
          media: { image: 'clean' },
        }),
        rule('rule-garage', 'Garage door open too long', {
          delivery: 'device-event',
          conditions: {
            sensorKinds: ['contact'],
            sensorDwell: {
              state: 'raised',
              afterSec: 600,
              repeatEverySec: 900,
              maxRepeats: 3,
              notifyOnEnd: true,
            },
          },
          media: { image: 'clean' },
        }),
        rule('rule-rain', 'Person in the garden while it rains', {
          delivery: 'immediate',
          conditions: {
            classes: ['person'],
            deviceReading: {
              deviceId: 9100,
              cap: 'weather',
              fieldPath: 'rainRate',
              operator: 'between',
              value: [0.2, 8],
              unit: 'mm/h',
            },
          },
          media: { image: 'clean' },
        }),
        rule('rule-flood', 'Water leak', {
          delivery: 'device-event',
          conditions: { sensorKinds: ['flood', 'appliance-cycle'] },
          media: { image: 'clean' },
        }),
      ],
    },
    'notificationRules.getConditionCatalog': {
      catalog: [
        {
          id: 'schedule',
          group: 'schedule',
          label: 'Schedule',
          valueType: 'schedule',
          operator: 'withinSchedule',
          appliesTo: ['immediate', 'track-end', 'device-event', 'package-event', 'system-event'],
          phase: 'P1',
          description: 'Weekly activation windows (invertible); absent = always active.',
        },
        {
          id: 'sensorKinds',
          group: 'device',
          label: 'Sensor kinds',
          valueType: 'stringList',
          operator: 'in',
          appliesTo: ['device-event'],
          phase: 'P1',
          description: 'Only these kinds of sensor event.',
        },
        {
          id: 'sensorTransition',
          group: 'device',
          label: 'Notify when',
          valueType: 'sensorTransition',
          options: [
            { value: '', label: 'When it starts and when it finishes' },
            { value: 'raised', label: 'Only when it starts' },
            { value: 'cleared', label: 'Only when it finishes' },
          ],
          operator: 'in',
          appliesTo: ['device-event'],
          phase: 'P2',
          description: 'Fire on one edge of a boolean sensor.',
        },
        {
          id: 'deviceReading',
          group: 'scope',
          label: 'Device reading',
          valueType: 'deviceReading',
          operator: 'in',
          appliesTo: ['immediate', 'track-end', 'device-event', 'package-event'],
          phase: 'P2',
          description:
            "Only fire while another device's number compares true. A reading that cannot be read, or is stale, does NOT fire.",
        },
        {
          id: 'sensorDwell',
          group: 'device',
          label: 'Stays in a state',
          valueType: 'sensorDwell',
          operator: 'in',
          appliesTo: ['device-event'],
          phase: 'P2',
          description: 'Fire when a sensor has stayed raised or cleared for a set time.',
        },
      ],
    },
    'notificationRules.getRuleLastRuns': { runs: [], horizonMs: null },
    'actions.list': [
      {
        id: 'internal:gate',
        name: 'Open the gate',
        addonId: 'system',
        source: 'internal',
        readOnly: false,
        steps: [{ kind: 'wait', seconds: 1 }],
        variables: [],
        status: { isRunning: false, lastRunAt: null, lastError: null },
      },
      {
        id: 'internal:siren',
        name: 'Sound the siren',
        addonId: 'system',
        source: 'internal',
        readOnly: false,
        steps: [{ kind: 'wait', seconds: 5 }],
        variables: [],
        status: { isRunning: false, lastRunAt: null, lastError: null },
      },
    ],
    'appRules.list': {
      rules: [...APP_RULES, ENERGY_RULE],
      sources: [
        { addonId: 'pipeline-analytics', status: 'ok' },
        { addonId: 'calendars', status: 'partial', skipped: 1, skippedIds: ['cal-garden'] },
      ],
    },
    'appRules.listSources': APP_RULE_SOURCES,
    'notificationRules.listSnoozes': { snoozes: [] },
    'auth.listLoginMethods': [],
    // A save is refused at the device, so the editor's own refusal renders (`source-rule-save`).
    'mut:appRules.save': {
      status: 'invalid',
      issues: [{ path: 'deviceId', message: 'This device has no energy system.' }],
    },
    'mut:addons.custom': (input: unknown) => {
      const action =
        input !== null && typeof input === 'object' && 'action' in input ? input.action : undefined
      if (action === 'nc.getRuleStatus') {
        const ruleId =
          input !== null && typeof input === 'object' && 'input' in input
            ? (input.input as { ruleId?: string }).ruleId
            : undefined
        if (ruleId === 'rule-garage') return DWELL_STATUS
        return { kind: 'none', reason: 'no live state' }
      }
      if (action === 'nc.listSummaryRules') return { rules: [SUMMARY], canAuthor: true }
      if (action === 'nc.listTimelapseRules') return { rules: [TIMELAPSE] }
      if (action === 'nc.listCalendarEventsRules') return { rules: [DIGEST_LEFT] }
      return { ok: true }
    },
    ...tagHandlers,
    ...notificationInstanceHandlers([
      {
        id: TARGET,
        addonId: 'notifiers',
        kind: 'ntfy',
        name: 'Family phones',
        enabled: true,
        config: {},
      },
    ]),
  },
})
