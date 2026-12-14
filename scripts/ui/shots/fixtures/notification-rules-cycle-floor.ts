/**
 * System → Notifications → Rules (planning#1224): an appliance-cycle rule on its
 * Conditions tab (`&rule=rule-cycle&editTab=conditions`) with the cycle floor, and a
 * scheduled system-event rule on its Notification tab (`&rule=rule-sys&editTab=notification`)
 * with the "send as written" switch.
 */
import { defineFixtures } from './_define'
import { notificationInstanceHandlers } from './_notification-instances'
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

export default defineFixtures({
  area: 'notification-rules-cycle-floor',
  description:
    'Rule editor: the appliance-cycle floor (Conditions) and "send as written" (Notification)',
  handlers: {
    'notificationRules.listRules': {
      rules: [
        rule('rule-cycle', 'Washer finished', {
          delivery: 'device-event',
          media: { image: 'clean' },
          conditions: {
            sensorKinds: ['appliance-cycle'],
            sensorTransition: 'cleared',
            applianceCycle: { minDurationSec: 2400, minEnergyKwh: 0.3 },
          },
        }),
        rule('rule-sys', 'Evening reminder', {
          delivery: 'system-event',
          media: { image: 'clean' },
          conditions: { systemEvent: { kinds: ['device-battery-low'] } },
          systemEventDelivery: {
            mode: 'modes',
            onActivation: false,
            onDeactivation: false,
            onSchedule: {
              schedule: {
                windows: [{ days: [0, 1, 2, 3, 4, 5, 6], startMinute: 1079, endMinute: 1080 }],
              },
              grouping: 'section',
              verbatim: true,
            },
          },
        }),
      ],
    },
    'notificationRules.getConditionCatalog': {
      catalog: [
        {
          id: 'sensorKinds',
          group: 'device',
          label: 'Sensor kinds',
          valueType: 'stringList',
          operator: 'in',
          appliesTo: ['device-event'],
          phase: 'P1',
        },
        {
          id: 'applianceCycle',
          group: 'device',
          label: 'Cycle floor',
          valueType: 'applianceCycle',
          operator: 'in',
          appliesTo: ['device-event'],
          phase: 'P2',
          description:
            'A finished appliance cycle shorter than a minimum duration, or using less than a minimum energy, is not announced.',
        },
        {
          id: 'systemEvent',
          group: 'scope',
          label: 'Events',
          valueType: 'systemEvent',
          operator: 'in',
          appliesTo: ['system-event'],
          phase: 'P1',
        },
      ],
    },
    'deviceManager.listDeviceIdsByCaps': [],
    'deviceManager.search': {
      items: [],
      total: 0,
      nextCursor: null,
      compatibleTotal: 0,
      fleetTotal: 0,
      hiddenIncompatible: 0,
    },
    'notificationOutput.listTargetKinds': [],
    'notificationRules.getTemplateCatalog': { vars: [], defaults: [] },
    'userManagement.listUsers': [],
    'actions.list': [],
    'tags.list': [],
    'preferences.get': {},
    'notificationRules.previewStateSummary': {},
    'notificationRules.getRuleLastRuns': { runs: [], horizonMs: null },
    'notificationRules.listSequences': { sequences: [] },
    'notificationRules.listSnoozes': { snoozes: [] },
    'auth.listLoginMethods': [],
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
