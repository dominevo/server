/**
 * System → Notifications → Rules (planning#1234): a lock rule on its Conditions tab
 * (`/notifications?tab=rules&rule=rule-lock&editTab=conditions`) with "Operated by"
 * (observed users of the chosen lock plus a typed name) and "Operated with" (methods).
 * `rule-lock-empty` covers a lock nobody has operated yet. Load with `helpers`.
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
  area: 'notification-rules-lock-principal',
  description: 'Rule editor Conditions tab of a lock rule: who operated it, and with what',
  handlers: {
    'notificationRules.listRules': {
      rules: [
        rule('rule-lock', 'Front door opened by family', {
          delivery: 'device-event',
          media: { image: 'clean' },
          conditions: {
            sensorKinds: ['lock'],
            sensorTransition: 'raised',
            devices: [941],
            lockUsers: [{ name: 'Alice' }, { name: 'Guest keypad' }],
            lockMethods: ['pin', 'fingerprint'],
          },
        }),
        rule('rule-lock-empty', 'Shed door opened', {
          delivery: 'device-event',
          media: { image: 'clean' },
          conditions: { sensorKinds: ['lock'], devices: [944] },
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
          description: 'Fire on one edge of a sensor.',
        },
        {
          id: 'lockUsers',
          group: 'device',
          label: 'Operated by',
          valueType: 'lockUsers',
          operator: 'in',
          appliesTo: ['device-event'],
          phase: 'P2',
          description:
            'Fire only when the lock says one of these users operated it. An operation the lock did not attribute to anyone never matches.',
        },
        {
          id: 'lockMethods',
          group: 'device',
          label: 'Operated with',
          valueType: 'lockMethods',
          operator: 'in',
          appliesTo: ['device-event'],
          phase: 'P2',
          description: 'Fire only for these ways of operating the lock.',
        },
      ],
    },
    'deviceTransitions.listLockPrincipals': (input: { deviceId: number }) =>
      input.deviceId === 941
        ? {
            principals: [
              {
                name: 'Alice',
                userRef: '1',
                method: 'pin',
                lastAt: NOW - 3_600_000,
              },
              {
                name: 'Marco',
                userRef: '2',
                method: 'fingerprint',
                lastAt: NOW - 7_200_000,
              },
              {
                name: null,
                userRef: '7',
                method: 'rfid',
                lastAt: NOW - 86_400_000,
              },
            ],
            complete: true,
          }
        : { principals: [], complete: true },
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
