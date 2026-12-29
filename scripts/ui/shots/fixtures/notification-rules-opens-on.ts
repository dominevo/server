/**
 * System -> Notifications -> Rules (planning#1715): what an opened notification shows first.
 * `rule=rule-gate`: one camera, live, every choice possible, a phone with its debug tools on.
 * `rule=rule-yard`: three cameras, nothing possible. `rule=rule-saved`: live saved, three cameras now.
 * The timelapse `Garden at night` has one phone. Add `&editTab=advanced` for the row of the rule.
 */
import { defineFixtures } from './_define'
import { notificationInstanceHandlers } from './_notification-instances'
import targets from './notification-rule-targets'
import { NOW } from './_time'

const PHONE = 'app-phone'
const TABLET = 'app-tablet'
const ECHO = 'echo-kitchen'

const CAMERAS = [
  { id: 941, name: 'Gate' },
  { id: 942, name: 'Yard' },
  { id: 943, name: 'Garden' },
].map((camera) => ({
  ...camera,
  type: 'camera',
  stableId: `demo:${camera.id}`,
  addonId: 'demo',
  parentDeviceId: null,
  location: null,
  areaId: null,
  online: true,
  disabled: false,
  features: [],
}))

function rule(id: string, name: string, extra: Record<string, unknown>): Record<string, unknown> {
  return {
    id,
    name,
    enabled: true,
    delivery: 'immediate',
    targets: [{ targetId: PHONE }, { targetId: TABLET }, { targetId: ECHO }],
    throttle: { cooldownSec: 60, scope: 'rule-device' },
    media: { image: 'clean' },
    priority: 3,
    createdBy: 'admin',
    createdAt: NOW - 86_400_000,
    updatedAt: NOW - 3_600_000,
    disabledTargetIds: [],
    ...extra,
  }
}

const THREE = { classes: ['person'], devices: [941, 942, 943] }

const TIMELAPSE = {
  id: 'tl-1',
  name: 'Garden at night',
  enabled: true,
  deviceIds: [942, 943],
  schedule: {
    windows: [{ days: [1, 2, 3, 4, 5], startMinute: 1260, endMinute: 420 }],
    timezone: 'Europe/Rome',
  },
  cadenceSec: 15,
  framerate: 10,
  targets: [{ targetId: PHONE }],
  targetOverrides: { [PHONE]: { priority: 3 } },
  previewMode: 'image',
  priority: 3,
  opensOn: 'live',
  createdBy: 'admin',
  createdAt: NOW - 86_400_000,
  updatedAt: NOW - 3_600_000,
  readOnly: false,
}

const SUMMARY = {
  id: 'sum-1',
  name: 'Overnight digest',
  enabled: true,
  deviceIds: [941, 942],
  window: { kind: 'schedule', schedule: TIMELAPSE.schedule },
  maxTiles: 9,
  maxAiImages: 6,
  rank: 'importance',
  barrierSeconds: 120,
  targets: [{ targetId: PHONE }],
  targetOverrides: { [PHONE]: { opensOn: 'live' } },
  captions: 'none',
  deliverEmpty: false,
  priority: 3,
  createdBy: 'admin',
  createdAt: NOW - 86_400_000,
  updatedAt: NOW - 3_600_000,
  readOnly: false,
}

const LEVELS = [
  { id: 'low', label: 'Low', ordinal: 1 },
  { id: 'default', label: 'Default', ordinal: 3 },
  { id: 'urgent', label: 'Urgent', ordinal: 5 },
]

export default defineFixtures({
  area: 'notification-rules-opens-on',
  description: 'Rule, destination and timelapse editors: what an opened notification shows first',
  handlers: {
    ...targets.handlers,
    'notificationRules.listRules': {
      rules: [
        rule('rule-gate', 'Person at the gate', {
          conditions: { classes: ['person'], devices: [941] },
          media: { image: 'clean', clip: true },
          opensOn: 'live',
          targetOverrides: { [PHONE]: { debugTools: true } },
        }),
        rule('rule-yard', 'Around the house', { conditions: THREE }),
        rule('rule-saved', 'Evening round', { conditions: THREE, opensOn: 'live' }),
      ],
    },
    'notificationOutput.listTargetKinds': [
      {
        kind: 'dominevo-app',
        label: 'Dominevo app',
        icon: 'smartphone',
        addonId: 'personal-devices',
        configSchema: { sections: [] },
        supportsDiscovery: false,
        caps: {
          attachments: {
            mediaTypes: ['image', 'gif', 'video', 'live-grant'],
            mode: 'both',
            max: 4,
          },
          actions: 3,
          levels: LEVELS,
          format: ['text'],
          clickUrl: true,
          sound: true,
          ttl: false,
          bodyMaxLen: 4096,
        },
      },
      {
        kind: 'alexa-echo',
        label: 'Alexa',
        icon: 'megaphone',
        addonId: 'import-alexa',
        configSchema: { sections: [] },
        supportsDiscovery: true,
        caps: {
          text: { title: true, body: false },
          attachments: { mediaTypes: [], mode: 'url', max: 0 },
          actions: 0,
          levels: LEVELS,
          format: ['text'],
          clickUrl: false,
          sound: false,
          ttl: false,
          bodyMaxLen: 250,
        },
      },
    ],
    'deviceManager.listAll': CAMERAS,
    'deviceManager.listDeviceIdsByCaps': CAMERAS.map((camera) => camera.id),
    'appRules.list': { rules: [], sources: [] },
    'appRules.listSources': { sources: [], targetOptions: [] },
    'mut:addons.custom': (input: unknown) => {
      const action =
        input !== null && typeof input === 'object' && 'action' in input ? input.action : undefined
      if (action === 'nc.listTimelapseRules') return { rules: [TIMELAPSE] }
      if (action === 'nc.listSummaryRules') return { rules: [SUMMARY], canAuthor: true }
      if (action === 'nc.listCalendarEventsRules') return { rules: [] }
      return { ok: true }
    },
    ...notificationInstanceHandlers([
      {
        id: PHONE,
        addonId: 'personal-devices',
        kind: 'dominevo-app',
        name: 'Hall phone',
        enabled: true,
      },
      {
        id: TABLET,
        addonId: 'personal-devices',
        kind: 'dominevo-app',
        name: 'Kitchen tablet',
        enabled: true,
      },
      {
        id: ECHO,
        addonId: 'import-alexa',
        kind: 'alexa-echo',
        name: 'Kitchen Echo',
        enabled: true,
      },
    ]),
  },
})
