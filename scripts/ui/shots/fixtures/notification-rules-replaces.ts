/**
 * System -> Notifications -> Rules (planning#1481): the Advanced tab of a rule that
 * replaces another (`/notifications?tab=rules&rule=rule-doorbell&editTab=advanced`),
 * and of the covered rule (`rule=rule-person`), which shows "Replaced by".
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
  area: 'notification-rules-replaces',
  description: 'Rule editor Advanced tab: Replaces these rules, and the Replaced by line',
  handlers: {
    'notificationRules.listRules': {
      rules: [
        rule('rule-doorbell', 'Doorbell rang', {
          delivery: 'device-event',
          media: { image: 'clean' },
          conditions: { sensorKinds: ['doorbell'], devices: [941] },
          replaces: { ruleIds: ['rule-person'], waitSec: 10, silenceSec: 60 },
        }),
        rule('rule-person', 'Person at the front door', {
          delivery: 'immediate',
          media: { image: 'best' },
          conditions: { classes: ['person'], devices: [941] },
        }),
        rule('rule-car', 'Car in the driveway', {
          delivery: 'immediate',
          media: { image: 'best' },
          conditions: { classes: ['car'], devices: [941] },
        }),
      ],
    },
    'notificationRules.getConditionCatalog': { catalog: [] },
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
