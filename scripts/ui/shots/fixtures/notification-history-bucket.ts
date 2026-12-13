/**
 * System → Notifications → History with bucket posts (planning#1042): two rule deliveries
 * beside two bucket posts (the built-in Alarm bucket at priority 5 and a user bucket at
 * priority 3). A bucket post has no camera (`deviceId` 0, `ruleId: 'bucket-post'`).
 */
import { defineFixtures } from './_define'
import base from './notification-rules'
import { NOW } from './_time'

const MIN = 60_000

function bucketRow(
  id: string,
  bucketId: string,
  bucketName: string,
  priority: number,
  title: string,
  body: string,
  ageMin: number,
) {
  return {
    id: `bucket-post:${id}`,
    ruleId: 'bucket-post',
    ruleName: bucketName,
    delivery: 'immediate',
    targetId: `bucket:${bucketId}`,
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
    bucketPost: {
      bucketId,
      bucketName,
      priority,
      senderUserId: 'alice',
      mine: { status: 'sent' },
      recipients: [
        { userId: 'alice', status: 'sent' },
        { userId: 'bob', status: 'sent' },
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
  area: 'notification-history-bucket',
  description: 'Delivery history: rule deliveries mixed with an Alarm and a user bucket post',
  handlers: {
    ...base.handlers,
    'notificationRules.getHistory': {
      entries: [
        bucketRow('p1', 'alarm', 'Alarm', 5, 'Smoke detected', 'Kitchen smoke sensor triggered', 4),
        ruleRow('trk-1', 101, 'person', 12),
        bucketRow('p2', 'family', 'Family', 3, 'Dinner', 'Ready at eight, come down', 35),
        ruleRow('trk-2', 101, 'car', 58),
      ],
    },
  },
})
