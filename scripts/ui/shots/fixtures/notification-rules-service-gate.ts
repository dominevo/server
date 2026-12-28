/**
 * System → Notifications → Rules: the service gate on the Conditions tab
 * (`&rule=<id>&editTab=conditions`). `rule-rain` has one, `rule-plain` has none, `rule-personal`
 * belongs to somebody else.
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
      ],
    },
    'notificationRules.getConditionCatalog': {
      catalog: [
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
          appliesTo: ['immediate'],
          phase: 'P3',
          description:
            'Only fire while a value of a service compares true: rain is expected, a calendar has an event now.',
        },
      ],
    },
  },
})
