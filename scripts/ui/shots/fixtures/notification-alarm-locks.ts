/**
 * System → Notifications → Alarm (`/notifications?tab=alarm`) with LOCKS, in
 * Italian: an alarm armed for the night that covers three locks, one window and
 * one shutter. One lock is locked again every 30 minutes, one did not lock last
 * night (jammed), one has no interval. Take it with
 * `--step wait:3000 --step "click:[role=tab]:has-text('Night')"`.
 */
import { defineFixtures } from './_define'
import base from './notification-alarm'
import { H, MINUTE, NOW } from './_time'

const IDS = [301, 302, 303, 304, 305]

const device = (id: number, name: string, type: string, areaId: string) => ({
  id,
  stableId: `dev-${id}`,
  addonId: 'provider-x',
  type,
  name,
  location: null,
  areaId,
  disabled: false,
  parentDeviceId: null,
  role: null,
  online: true,
  probed: true,
  features: [],
  isCamera: false,
  config: {},
  secretConfigPaths: [],
  metadata: {},
})
const area = (id: string, name: string, parentId: string | null) => ({ id, name, parentId })
const sensor = (deviceId: number, reading: string, state: string, controllable: boolean) => ({
  deviceId,
  reading,
  state,
  unknownWhy: null,
  online: true,
  controllable,
})
const coverage = (mode: string) => ({
  mode,
  ruleCount: 1,
  allDevices: false,
  allDevicesExcept: [],
  deviceIds: IDS,
  skippedDevices: [],
})

export default defineFixtures({
  area: 'notification-alarm-locks',
  description:
    'Alarm page in Italian, armed for the night: three locks (one with an interval, one that did not lock), a window and a shutter',
  handlers: {
    ...base.handlers,
    'auth.me': { id: 'u-admin', username: 'admin', isAdmin: true, language: 'it' },
    'alerts.list': [],
    'alerts.getUnreadCount': 0,
    'notificationRules.getAlarmConfig': {
      deviceId: 900,
      settings: {
        entryDelaySec: 30,
        exitDelaySec: 45,
        triggeredDurationSec: 120,
        announceArm: false,
        announceTargets: [],
        nonBlocking: [],
        blocking: [],
        secureOnArmOff: [],
        relockEvery: [{ mode: 'night', locks: [{ deviceId: 302, minutes: 30 }] }],
        modeDelays: [],
      },
      coverage: ['home', 'away', 'night'].map(coverage),
      live: {
        state: 'armed_night',
        targetMode: 'night',
        availableModes: ['home', 'away', 'night'],
        openings: [],
        exclusions: [],
        bypassedInputs: [],
        locks: [
          { deviceId: 302, lastFailure: null },
          { deviceId: 303, lastFailure: { reason: 'jammed', at: NOW - 10 * H - 26 * MINUTE } },
          { deviceId: 304, lastFailure: null },
        ],
      },
    },
    'notificationRules.getAlarmSensors': {
      sensors: [
        sensor(301, 'closed', 'closed', false),
        sensor(302, 'closed', 'locked', true),
        sensor(303, 'open', 'jammed', true),
        sensor(304, 'closed', 'locked', true),
        sensor(305, 'closed', 'closed', true),
      ],
      readAt: 1,
    },
    'deviceManager.listDeviceIdsByCaps': IDS,
    'deviceManager.listAreas': [
      area('ground', 'Ground floor', null),
      area('kitchen', 'Kitchen', 'ground'),
      area('hall', 'Hall', 'ground'),
      area('garage', 'Garage', 'ground'),
      area('study', 'Study', 'ground'),
    ],
    'deviceManager.listAll': [
      device(301, 'Kitchen window', 'sensor', 'kitchen'),
      device(302, 'Front lock', 'lock', 'hall'),
      device(303, 'Back lock', 'lock', 'kitchen'),
      device(304, 'Garage lock', 'lock', 'garage'),
      device(305, 'Study shutter', 'cover', 'study'),
    ],
  },
})
