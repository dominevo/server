/**
 * System → Notifications → History with group posts (planning#1259): two rule deliveries
 * beside two posts to notifier groups (priority 5 and 3). A group post has no camera
 * (`deviceId` 0, `ruleId: 'group-post'`).
 */
import { defineFixtures } from './_define'
import base from './notification-rules'
import { NOW } from './_time'

const MIN = 60_000

function groupRow(
  id: string,
  groupId: string,
  groupName: string,
  priority: number,
  title: string,
  body: string,
  ageMin: number,
) {
  return {
    id: `group-post:${id}`,
    ruleId: 'group-post',
    ruleName: groupName,
    delivery: 'immediate',
    targetId: groupId,
    deviceId: 0,
    recordKind: 'system-event',
    recordId: id,
    status: 'sent',
    attempts: 1,
    createdAt: NOW - ageMin * MIN,
    updatedAt: NOW - ageMin * MIN + 800,
    subject: { deviceId: 0, className: '', zones: [], timestamp: NOW - ageMin * MIN },
    title,
    body,
    groupPost: {
      groupId,
      groupName,
      priority,
      senderUserId: 'alice',
      members: [
        { targetId: 'phone-alice', status: 'sent' },
        { targetId: 'phone-bob', status: 'sent' },
      ],
    },
  }
}

function ruleRow(id: string, deviceId: number, className: string, ageMin: number) {
  return {
    id: `rule-door:${id}:ntfy-family`,
    ruleId: 'rule-door',
    ruleName: 'Front door',
    delivery: 'track-end',
    targetId: 'ntfy-family',
    deviceId,
    recordKind: 'track-end',
    recordId: id,
    status: 'sent',
    attempts: 1,
    createdAt: NOW - ageMin * MIN,
    updatedAt: NOW - ageMin * MIN + 500,
    subject: { deviceId, className, zones: ['Porch'], timestamp: NOW - ageMin * MIN },
  }
}

export default defineFixtures({
  area: 'notification-history-group',
  description: 'Delivery history: rule deliveries mixed with two posts to notifier groups',
  handlers: {
    ...base.handlers,
    'notificationRules.getHistory': {
      entries: [
        groupRow('p1', 'grp-alarm', 'Alarm', 5, 'Smoke detected', 'Kitchen smoke sensor triggered', 4),
        ruleRow('trk-1', 101, 'person', 12),
        groupRow('p2', 'grp-family', 'Family', 3, 'Dinner', 'Ready at eight, come down', 35),
        ruleRow('trk-2', 101, 'car', 58),
      ],
    },
  },
})
