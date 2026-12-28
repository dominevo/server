/**
 * System → Notifications → Rules: the service gate on the Conditions tab
 * (`&rule=<id>&editTab=conditions`). `rule-rain` has one, `rule-plain` has none, `rule-personal`
 * belongs to somebody else, `rule-system` is about the system and also sends a summary, and
 * `rule-schedule` speaks only in its summary, which its value holds now.
 */
import { serviceHandlers } from './_services'
import { defineFixtures } from './_define'
import cycle from './notification-rules-cycle-floor'
import { NOW } from './_time'

const RAIN = {
  ref: { service: 'weather', item: 'lake', value: 'rain.chance', args: { when: 'next-3-hours' } },
  operator: 'gt',
  value: 60,
  unit: '%',
  whenUnknown: 'notify',
}

const EVERY_MORNING = {
  timezone: 'Europe/Rome',
  windows: [{ days: [0, 1, 2, 3, 4, 5, 6], startMinute: 480, endMinute: 481 }],
}

function rule(id: string, name: string, extra: Record<string, unknown>): Record<string, unknown> {
  return {
    id,
    name,
    enabled: true,
    delivery: 'immediate',
    media: { image: 'clean' },
    targets: [{ targetId: 'ntfy-family' }],
    throttle: { cooldownSec: 60, scope: 'rule-device' },
    priority: 3,
    createdBy: 'admin',
    createdAt: NOW - 86_400_000,
    updatedAt: NOW - 3_600_000,
    disabledTargetIds: [],
    ...extra,
  }
}

export default defineFixtures({
  area: 'notification-rules-service-gate',
  description: 'Rule editor: the condition on a service value',
  handlers: {
    ...cycle.handlers,
    ...serviceHandlers,
    'notificationRules.listRules': {
      rules: [
        rule('rule-rain', 'Cushions out in the rain', { conditions: { serviceValue: RAIN } }),
        rule('rule-plain', 'Anybody in the garden', { conditions: {} }),
        rule('rule-personal', 'Rain at my place', {
          ownerUserId: 'user-anna',
          conditions: { serviceValue: RAIN },
        }),
        rule('rule-system', 'Cabin offline before the rain', {
          delivery: 'system-event',
          media: { image: 'none' },
          conditions: { systemEvent: { kinds: ['node-offline'] }, serviceValue: RAIN },
          systemEventDelivery: {
            mode: 'modes',
            onActivation: true,
            onDeactivation: false,
            onSchedule: { schedule: EVERY_MORNING },
          },
        }),
        rule('rule-schedule', 'What is open, before the rain', {
          delivery: 'system-event',
          media: { image: 'none' },
          conditions: { systemEvent: { kinds: ['node-offline'] }, serviceValue: RAIN },
          systemEventDelivery: {
            mode: 'modes',
            onActivation: false,
            onDeactivation: false,
            onSchedule: { schedule: EVERY_MORNING },
          },
        }),
      ],
    },
    'mut:notificationRules.previewStateSummary': {
      empty: true,
      count: 0,
      text: '',
      sections: [],
      dropped: {},
      excludedGroups: [],
      split: 'rule',
      rows: [],
      serviceValue: { verdict: false, whenUnknown: 'notify', passes: false },
    },
    'nodes.directory': {
      complete: true,
      nodes: [{ id: 'hub', name: 'Hub', isHub: true, isOnline: true }],
    },
    'mut:notificationRules.testRule': {
      results: [
        {
          recordId: 'r1',
          recordKind: 'track',
          deviceId: 4,
          timestamp: NOW - 600_000,
          label: 'person',
          wouldFire: true,
          serviceValue: { verdict: null, reason: 'expired', whenUnknown: 'notify', passes: true },
        },
      ],
    },
    'notificationRules.getConditionCatalog': {
      catalog: [
        {
          id: 'systemEvent',
          group: 'system',
          label: 'System event',
          valueType: 'systemEvent',
          operator: 'in',
          appliesTo: ['system-event'],
          phase: 'P1',
        },
        {
          id: 'deviceReading',
          group: 'scope',
          label: 'Device reading',
          valueType: 'deviceReading',
          operator: 'in',
          appliesTo: ['immediate'],
          phase: 'P2',
        },
        {
          id: 'serviceValue',
          group: 'scope',
          label: 'Service value',
          valueType: 'serviceValue',
          operator: 'in',
          appliesTo: ['immediate', 'system-event'],
          phase: 'P3',
          description:
            'Only fire while a value of a service compares true: rain is expected, a calendar has an event now.',
        },
      ],
    },
  },
})
