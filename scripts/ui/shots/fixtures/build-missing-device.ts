/**
 * Build page: a scheduler and an automation that name a device the registry no longer
 * has (id 999: not in `deviceManager.listAll`). Open the scheduler with
 * `--route "/automations?tab=schedulers&scheduler=sch-missing"` (click the first
 * timeline marker for its step; Save shows the refusal on that step) and the automation with
 * `--route "/automations?tab=automations&block=blk-missing"`.
 */
import { generateAutomationBlock } from '../../../../packages/types/src/automation/codegen.ts'
import { defineFixtures } from './_define'
import { MINUTE, NOW } from './_time'
import build from './build'

const GONE = 999
const FEEDER = 201

const ON_GONE_AND_FEEDER = {
  kind: 'command',
  actionId: 'switch.on',
  target: { kind: 'devices', ids: [FEEDER, GONE] },
}

const MISSING_SCHEDULER = {
  id: 'sch-missing',
  name: 'Morning feeder',
  enabled: true,
  priority: 0,
  maxLateMs: 10 * MINUTE,
  createdAt: NOW - 3 * 86_400_000,
  updatedAt: NOW - 2 * 3_600_000,
  activeWhen: {
    kind: 'all',
    children: [
      {
        kind: 'device-is',
        deviceId: GONE,
        cap: 'switch',
        fieldPath: 'on',
        operator: 'eq',
        value: true,
      },
    ],
  },
  profiles: [
    {
      id: 'every-day',
      name: 'Every day',
      enabled: true,
      days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'],
      points: [
        {
          id: 'feed',
          at: { kind: 'clock', hh: 8, mm: 0 },
          mode: 'edge',
          steps: [ON_GONE_AND_FEEDER],
        },
      ],
    },
  ],
}

const RECIPE = {
  when: {
    kind: 'device-becomes' as const,
    deviceId: GONE,
    cap: 'motion',
    fieldPath: 'detected',
    becomes: true,
  },
  actions: [
    {
      kind: 'command' as const,
      actionId: 'switch.on',
      target: { kind: 'devices' as const, ids: [GONE] },
      args: {},
    },
    { kind: 'wait' as const, seconds: 5 },
  ],
}

const MISSING_BLOCK = {
  id: 'blk-missing',
  name: 'Feed on motion',
  code: generateAutomationBlock({ name: 'Feed on motion', recipe: RECIPE }),
  enabled: true,
  createdAt: NOW - 86_400_000,
  updatedAt: NOW - 3_600_000,
  createdBy: 'admin',
  status: 'running',
  lastChangedAt: NOW - 3_600_000,
}

export default defineFixtures({
  area: 'build-missing-device',
  description: 'Build: a scheduler and an automation naming a device the registry no longer has',
  handlers: {
    ...build.handlers,
    'coreBlocks.list': { blocks: [MISSING_BLOCK] },
    'coreBlocks.getTraces': { traces: [], lastError: null },
    'schedulers.list': [MISSING_SCHEDULER],
    'template.list': [],
    'schedulers.getTraces': { traces: [] },
    'schedulers.getStatus': [],
    'schedulers.conflicts': { conflicts: [] },
    'system.getSiteLocation': {
      location: { latitude: 41.9, longitude: 12.5 },
      timeZone: 'Europe/Rome',
      derivationAttemptedAt: null,
      derivationError: null,
    },
    'mut:schedulers.update': {
      __error: `[invalid-scheduler] profiles.0.points.0.steps.0: device ${GONE} no longer exists (named by a switch.on step): remove it or replace it`,
    },
    // No critical alert panel over the editor.
    'alerts.getUnreadCount': 0,
    'alerts.list': [],
    'auth.listLoginMethods': [],
    'preferences.get': { rows: [] },
  },
})
