/**
 * System → Notifications → History with deliveries another rule replaced (planning#1481): a
 * sent row, and a row the doorbell rule replaced, which reads "Replaced by Doorbell".
 */
import { defineFixtures } from './_define'
import base from './notification-rules'
import { NOW } from './_time'

const MIN = 60_000

function ruleRow(id: string, name: string, ageMin: number, replacedBy?: string) {
  const key = `${id}-${ageMin}`
  return {
    id: `${key}:ntfy-family`,
    ruleId: id,
    ruleName: name,
    delivery: 'immediate',
    targetId: 'ntfy-family',
    deviceId: 101,
    recordKind: 'object-event',
    recordId: `ev-${key}`,
    status: 'sent',
    attempts: 1,
    createdAt: NOW - ageMin * MIN,
    updatedAt: NOW - ageMin * MIN + 500,
    subject: {
      deviceId: 101,
      className: 'person',
      zones: ['Porch'],
      timestamp: NOW - ageMin * MIN,
    },
    ...(replacedBy !== undefined
      ? { replacedBy: { ruleId: 'rule-bell', ruleName: replacedBy } }
      : {}),
  }
}

export default defineFixtures({
  area: 'notification-history-replaced',
  description: 'Delivery history with a notification another rule replaced',
  handlers: {
    ...base.handlers,
    'notificationRules.getHistory': {
      entries: [
        ruleRow('rule-bell', 'Doorbell', 3),
        ruleRow('rule-person', 'Person at the door', 3, 'Doorbell'),
        ruleRow('rule-person', 'Person at the door', 40),
      ],
    },
  },
})
