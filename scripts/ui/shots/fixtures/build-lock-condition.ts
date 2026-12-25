/**
 * Build → Automations editor with an "Only if…" on a lock: the declared values
 * of a state, by the vocabulary's names, and a picker listing several kinds.
 * Open with `--route "/automations?tab=automations&block=blk-lock"`.
 */
import { generateAutomationBlock } from '../../../../packages/types/src/automation/codegen.ts'
import { defineFixtures } from './_define'
import { NOW } from './_time'
import build from './build'

const FLEET = [
  { id: 301, name: 'Front door', type: 'lock', cap: 'lock-control', location: 'Hall' },
  { id: 302, name: 'Ceiling', type: 'light', cap: 'switch', location: 'Hall' },
  { id: 303, name: 'Entrance', type: 'camera', cap: 'motion', location: 'Hall' },
  { id: 304, name: 'Blind', type: 'cover', cap: 'cover', location: 'Kitchen' },
].map((row) => ({
  ...row,
  stableId: `dev-${String(row.id)}`,
  addonId: 'provider-homeassistant',
  integrationId: 'int-ha',
  integrationLabel: 'House',
  disabled: false,
  parentDeviceId: null,
  role: null,
  online: true,
  probed: true,
  compatible: true,
  features: [],
  isCamera: row.type === 'camera',
  config: {},
  secretConfigPaths: [],
  metadata: {},
  values: [{ cap: row.cap, path: 'state', label: 'State', reading: null }],
}))

const RECIPE = {
  when: { kind: 'interval' as const, minutes: 60 },
  actions: [
    {
      kind: 'wait' as const,
      seconds: 5,
      if: {
        kind: 'all' as const,
        children: [
          {
            kind: 'device-is' as const,
            deviceId: 301,
            cap: 'lock-control',
            fieldPath: 'state',
            operator: 'eq' as const,
            value: 'unlocked',
          },
        ],
      },
    },
  ],
  runMode: { mode: 'cooldown' as const, minutes: 60 },
}

export default defineFixtures({
  area: 'build-lock-condition',
  description: 'Build → Automations editor with a condition on the state of a lock',
  handlers: {
    ...build.handlers,
    'coreBlocks.list': {
      blocks: [
        {
          id: 'blk-lock',
          name: 'Only while the door is open',
          code: generateAutomationBlock({ name: 'Only while the door is open', recipe: RECIPE }),
          enabled: true,
          createdAt: NOW - 86_400_000,
          updatedAt: NOW - 3_600_000,
          createdBy: 'admin',
          status: 'running',
          lastChangedAt: NOW - 3_600_000,
        },
      ],
    },
    'coreBlocks.getTraces': { traces: [], lastError: null },
    'schedulers.list': [],
    'auth.listLoginMethods': [],
    'preferences.get': { rows: [] },
    'deviceManager.listAll': FLEET,
    'deviceManager.getDevice': (input: { deviceId?: number }) =>
      FLEET.find((d) => d.id === input.deviceId) ?? null,
    'deviceManager.search': (input: { ids?: number[]; types?: string[] }) => {
      const items = FLEET.filter(
        (d) =>
          (input.ids === undefined || input.ids.includes(d.id)) &&
          (input.types === undefined || input.types.length === 0 || input.types.includes(d.type)),
      ).toSorted((a, b) => a.type.localeCompare(b.type))
      return {
        items,
        nextCursor: null,
        total: items.length,
        compatibleTotal: items.length,
        fleetTotal: FLEET.length,
        hiddenIncompatible: 0,
        facets: {
          locations: [],
          integrations: [],
          types: FLEET.map((d) => ({ value: d.type, count: 1 })),
        },
        suggested: [],
        missingIds: (input.ids ?? []).filter((id) => !FLEET.some((d) => d.id === id)),
      }
    },
    'deviceManager.getWireableFields': (input: { deviceId?: number }) =>
      input.deviceId === 301
        ? {
            caps: [
              {
                cap: 'lock-control',
                fields: [
                  {
                    path: 'state',
                    kind: 'enum',
                    enumValues: ['locked', 'unlocked', 'locking', 'unlocking', 'jammed'],
                  },
                ],
              },
            ],
          }
        : { caps: [] },
  },
})
