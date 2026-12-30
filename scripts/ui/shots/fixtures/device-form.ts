/**
 * The form of a device on its Customize tab (`/devices/<id>?tab=customize`): one two-relay board per
 * state. Load alone (`--fixtures device-form`).
 *   970 converted, may change: pick the container for a preview with moves, stays, risks and an
 *       owner that could not be read; pick "Garden pump" for one form to another, with things that are lost
 *   971 the preview is refused
 *   972 a change is under way
 *   973 a container with things left behind, and a form that was not taken still giving back
 *   974 a pick that is not in force
 *   977 things left behind while the choice is automatic
 *   975 the forms could not be read; 976 they are not answered yet
 * Open a preview with `--step 'click:[data-testid="device-form-choice-container"]'`.
 * Names are invented.
 */

import { defineFixtures } from './_define'
import washerArea from './customize-washer'

const BRIDGE = 'relay-bridge'

const board = (id: number, type: string) => ({
  id,
  stableId: `relay-bridge:board-${id}`,
  addonId: BRIDGE,
  type,
  name: 'Garden board',
  location: 'Garden',
  disabled: false,
  parentDeviceId: null,
  role: null,
  online: true,
  probed: true,
  features: ['resyncable'],
  isCamera: false,
  config: {},
  secretConfigPaths: [],
  metadata: {},
})

const DEVICES = [
  board(970, 'light'),
  board(971, 'light'),
  board(972, 'container'),
  board(973, 'container'),
  board(974, 'container'),
  board(975, 'light'),
  board(976, 'light'),
  board(977, 'container'),
]

const FORMS = {
  forms: [
    { key: 'relay-1', type: 'light', label: 'Path lights' },
    { key: 'relay-2', type: 'switch', label: 'Garden pump' },
    { key: 'container', type: 'container', label: 'Container' },
  ],
  automatic: 'container',
  current: 'relay-1',
  choice: 'relay-1',
  changeable: true,
  reasons: [],
  waiting: [],
  left: [],
}

const ref = (kind: string, owner: string, refId: string, label: string) => ({
  kind,
  owner,
  refId,
  label,
})
const moves = (kind: string, owner: string, refId: string, label: string) => ({
  ...ref(kind, owner, refId, label),
  outcome: 'would-repoint',
  detail: '',
})

const actsOn = (next: string | null) => ({ risk: next === null ? 'may-stop' : 'other-control' })

const LEFT_SETTING = {
  ...ref('device-link', BRIDGE, 'delay', 'Setting delay'),
  reason: 'cannot-move',
  risk: 'may-stop',
  cause: { code: 'owner-not-ready', owner: BRIDGE },
}

const back = (next: string | null) => ({
  from: 'relay-1',
  creates: {
    key: 'relay-1',
    type: 'light',
    label: 'Path lights',
    stableId: 'relay-bridge:board-970:relay-1',
  },
  moves: [
    moves('automation', 'automation-engine', 'a1', 'Path lights at sunset'),
    moves('notification-rule', 'notification-center', 'r1', 'Lights left on'),
    moves('export', 'voice-export', 'e1', 'Path lights'),
    moves('device-link', BRIDGE, 'invert', 'Setting invert'),
  ],
  stays: [
    {
      ...ref('dashboard', 'dashboards', 'd1', 'Garden'),
      reason: 'shared',
      risk: null,
      cause: null,
    },
    {
      ...ref('automation', 'automation-engine', 'a2', 'Everything off at night'),
      reason: 'own',
      ...actsOn(next),
      cause: null,
    },
    {
      ...ref('scheduler', 'automation-engine', 's1', 'Weekend evenings'),
      reason: 'merged',
      ...actsOn(next),
      cause: null,
    },
  ],
  unread: ['weather-panel'],
  recorded: true,
  lost: ['energy-meter'],
  externalIdentityChange: [{ owner: 'voice-export', label: 'Path lights' }],
  childDeviceId: null,
})

const pumpFold = (deviceId: number) => ({
  deviceId,
  status: 'dry-run',
  childDeviceId: 981,
  declaredType: 'switch',
  typeMatches: null,
  refusals: [],
  lost: [
    ref('dashboard', 'dashboards', 'd2', 'Water'),
    ref('access', 'dashboards', 'u1', 'Gardener'),
    ref('tag', 'device-manager', 'Summer', 'Summer'),
    ref('alias', 'device-manager', 'alias', 'garden_pump'),
  ],
  unread: [],
  repoint: {
    from: 981,
    to: deviceId,
    dryRun: true,
    providers: [{ addonId: 'automation-engine', read: 'ok', error: null }],
    references: [moves('automation', 'automation-engine', 'a3', 'Water the beds at dawn')],
    settingsLost: [],
    externalIdentityChange: [],
  },
})

interface SetInput {
  readonly deviceId: number
  readonly key: string
  readonly dryRun: boolean
}

export default defineFixtures({
  area: 'device-form',
  description: 'The form of a device: choice, preview, refused, under way, left behind',
  handlers: {
    ...washerArea.handlers,
    'coreBlocks.getCustomizationFor': null,
    'deviceManager.listAll': DEVICES,
    'deviceManager.getDevice': (i: { deviceId: number }) =>
      DEVICES.find((d) => d.id === i.deviceId) ?? null,
    'deviceManager.getBindings': (i: { deviceId: number }) => ({
      deviceId: i.deviceId,
      entries: [],
    }),
    'deviceManager.getChildren': [],
    'deviceManager.getBindingsBatch': [],
    'heroLayout.getHeroModel': null,
    'tags.list': [],
    'deviceManager.getDeviceForms': (i: { deviceId: number }) => {
      if (i.deviceId === 972) {
        return {
          ...FORMS,
          current: 'container',
          choice: 'container',
          changeable: false,
          reasons: [{ code: 'under-way' }, { code: 'part-not-created', part: 'Path lights' }],
        }
      }
      if (i.deviceId === 973) {
        return {
          ...FORMS,
          current: 'container',
          choice: 'container',
          waiting: [
            { code: 'owner-failed', owner: 'voice-export', detail: 'the bridge is not connected' },
          ],
          left: [
            {
              ...ref('automation', 'automation-engine', 'a4', 'Lights with the gate'),
              reason: 'cannot-move',
              ...actsOn(null),
              cause: {
                code: 'owner-refused',
                owner: 'automation-engine',
                detail: 'it was edited by hand',
              },
            },
            LEFT_SETTING,
          ],
        }
      }
      if (i.deviceId === 977) {
        return { ...FORMS, current: 'container', choice: null, left: [LEFT_SETTING] }
      }
      if (i.deviceId === 974) return { ...FORMS, current: 'container', choice: 'relay-2' }
      if (i.deviceId === 975) return { __error: 'the device store did not answer' }
      if (i.deviceId === 976) return { __hang: true }
      return FORMS
    },
    'mut:deviceManager.setDeviceForm': (i: SetInput) => {
      if (i.deviceId === 971) {
        return {
          status: 'refused',
          choice: 'relay-1',
          refusals: [
            { code: 'device-offline' },
            { code: 'owner-unread', owner: 'voice-export', detail: 'timed out' },
          ],
          report: null,
          back: null,
          stamp: null,
        }
      }
      const pump = i.key === 'relay-2'
      if (i.deviceId === 973 || i.deviceId === 977) {
        // The container again: nothing is converted, and the setting still does not move.
        const { reason: _reason, risk: _risk, cause, ...thing } = LEFT_SETTING
        const refusals = i.dryRun ? [] : [{ code: 'thing-stays', thing, cause }]
        const status = i.dryRun ? 'dry-run' : 'refused'
        return { status, choice: null, refusals, report: null, back: null, stamp: 'preview-1' }
      }
      return {
        status: i.dryRun ? 'dry-run' : 'applied',
        choice: i.key,
        refusals: [],
        report: pump ? pumpFold(i.deviceId) : null,
        back: back(pump ? 'Garden pump' : null),
        stamp: i.dryRun ? 'preview-1' : null,
      }
    },
    'addons.list': [
      { manifest: { id: 'automation-engine', name: 'Automations' } },
      { manifest: { id: 'notification-center', name: 'Notifications' } },
      { manifest: { id: 'dashboards', name: 'Dashboards' } },
      { manifest: { id: 'voice-export', name: 'Voice assistant' } },
      { manifest: { id: 'weather-panel', name: 'Weather panel' } },
      { manifest: { id: 'energy-meter', name: 'Energy meter' } },
      { manifest: { id: BRIDGE, name: 'Relay bridge' } },
    ],
  },
})
