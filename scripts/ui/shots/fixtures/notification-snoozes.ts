/**
 * System → Notifications with snooze windows (planning#859): "Silenced right now" lists a
 * rule window, a whole-feed window and a window filtered on one addon-event payload value
 * (`series = Shark Tales`); the delivery history carries one addon-event row whose
 * detail offers to silence that value.
 */
import { defineFixtures } from './_define'
import base from './notification-rules'
import { NOW } from './_time'

const KIND_ID = 'series-scraper/new-episode'

export default defineFixtures({
  area: 'notification-snoozes',
  description: 'Snooze windows incl. a payload-filtered one, and an addon-event history row',
  handlers: {
    ...base.handlers,
    'notificationRules.listSnoozes': {
      snoozes: [
        {
          id: 'sn-filtered',
          userId: 'admin',
          scope: 'all',
          payloadMatch: { series: 'Shark Tales' },
          startedAt: NOW - 3_600_000,
          expiresAt: NOW + 23 * 3_600_000,
          global: false,
          summary: true,
        },
        {
          id: 'sn-rule',
          userId: 'admin',
          scope: 'rule',
          ruleId: 'rule-door',
          startedAt: NOW - 600_000,
          expiresAt: NOW + 3_000_000,
          global: false,
          summary: true,
        },
      ],
    },
    'nodes.listAddonEventKinds': [
      {
        id: KIND_ID,
        addonId: 'series-scraper',
        nodeId: 'hub',
        kind: 'new-episode',
        label: { key: 'kind.newEpisode', en: 'New episode' },
        group: 'integrations',
        noise: false,
        payload: {
          type: 'object',
          properties: {
            series: { type: 'string' },
            season: { type: 'integer' },
          },
        },
      },
    ],
    'notificationRules.getHistory': {
      entries: [
        {
          id: 'rule-door:ev-1:ntfy-family',
          ruleId: 'rule-door',
          ruleName: 'Series scraper',
          delivery: 'immediate',
          targetId: 'ntfy-family',
          deviceId: 0,
          recordKind: 'system-event',
          recordId: 'ev-1',
          status: 'sent',
          attempts: 1,
          createdAt: NOW - 1_800_000,
          updatedAt: NOW - 1_799_000,
          subject: {
            deviceId: 0,
            className: '',
            zones: [],
            timestamp: NOW - 1_800_000,
            systemEvent: {
              kind: 'addon-event',
              subject: `addon-event:${KIND_ID}`,
              title: 'New episode',
              body: 'From series-scraper',
              data: { payload: { series: 'Shark Tales', season: 2 } },
            },
          },
          title: 'New episode',
          body: 'From series-scraper',
        },
      ],
    },
  },
})
