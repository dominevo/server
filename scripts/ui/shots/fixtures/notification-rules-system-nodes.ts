/**
 * System → Notifications → Rules, a node/addon system-event rule opened on
 * its Conditions tab (`&rule=rule-nodes&editTab=conditions`): the node and
 * package scope lists. Self-contained. Invented data only.
 */
import { defineFixtures } from './_define'
import { notificationInstanceHandlers } from './_notification-instances'
import { NOW } from './_time'

export default defineFixtures({
  area: 'notification-rules-system-nodes',
  description: 'Rule editor Conditions tab of a node and addon rule: node and package scope lists',
  handlers: {
    'notificationRules.listRules': {
      rules: [
        {
          id: 'rule-nodes',
          name: 'Fleet changes',
          enabled: true,
          targets: [{ targetId: 'ntfy-family' }],
          throttle: { cooldownSec: 60, scope: 'rule-device' },
          priority: 3,
          createdBy: 'admin',
          createdAt: NOW - 86_400_000,
          updatedAt: NOW - 3_600_000,
          disabledTargetIds: [],
          delivery: 'system-event',
          media: { image: 'clean' },
          conditions: {
            systemEvent: {
              kinds: ['addon-updated'],
              nodeIds: ['hub', 'gone-node'],
              packageNames: ['@dominevo/addon-ai'],
            },
          },
        },
      ],
    },
    'notificationRules.getConditionCatalog': {
      catalog: [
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
    'notificationRules.getRuleLastRuns': { runs: [], horizonMs: null },
    'notificationRules.listSequences': { sequences: [] },
    'notificationRules.listSnoozes': { snoozes: [] },
    'auth.listLoginMethods': [],
    ...notificationInstanceHandlers([
      {
        id: 'ntfy-family',
        addonId: 'notifiers',
        kind: 'ntfy',
        name: 'Family phones',
        enabled: true,
        config: {},
      },
    ]),
    'nodes.directory': {
      complete: true,
      nodes: [
        { id: 'hub', name: 'Hub', isHub: true, isOnline: true },
        { id: 'agent-a', name: 'Garage agent', isHub: false, isOnline: true },
        { id: 'agent-b', name: 'Attic agent', isHub: false, isOnline: false },
      ],
    },
    'addons.listPackages': [
      { name: '@dominevo/addon-ai', version: '0.2.17' },
      { name: '@dominevo/addon-reolink', version: '1.4.0' },
      { name: '@dominevo/addon-hikvision', version: '2.0.3' },
    ],
  },
})
