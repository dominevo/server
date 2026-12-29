/**
 * Build → automation editor with a cover step and a light step
 * (`/automations?tab=automations&block=blk-sentence`): the step sentences
 * carry the unit of a number and tell device names and values apart from the
 * template words, and a timed "Turn on" says when it goes off. Reuses the `build` area's handlers and adds two devices.
 */
import { generateAutomationBlock } from '../../../../packages/types/src/automation/codegen.ts'
import type { DeviceInfo, DeviceSearchInput } from '@dominevo/types'
import { DeviceType } from '@dominevo/types'
import { searchDevices } from '../../../../packages/system/src/builtins/device-manager/device-search'
import { defineFixtures } from './_define'
import { NOW } from './_time'
import build from './build'

const BASE = {
  addonId: 'provider-homeassistant',
  location: 'Bedroom',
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
  integrationId: 'int-ha',
}
const BLIND: DeviceInfo = {
  ...BASE,
  id: 301,
  stableId: 'cover.bedroom',
  type: DeviceType.Cover,
  name: 'Bedroom blind',
}
const LAMP: DeviceInfo = {
  ...BASE,
  id: 302,
  stableId: 'light.bedroom',
  type: DeviceType.Light,
  name: 'Bedroom lamp',
}
const EXTRA: readonly DeviceInfo[] = [BLIND, LAMP]

const RECIPE = {
  when: { kind: 'interval' as const, minutes: 480 },
  actions: [
    {
      kind: 'command' as const,
      target: { kind: 'devices' as const, ids: [301] },
      actionId: 'cover.position',
      args: { position: 60 },
    },
    {
      kind: 'command' as const,
      target: { kind: 'devices' as const, ids: [302] },
      actionId: 'switch.on',
      onFor: { seconds: 1800 },
    },
  ],
  runMode: { mode: 'cooldown' as const, minutes: 60 },
}

const BLOCK = {
  id: 'blk-sentence',
  name: 'Wake up the bedroom',
  code: generateAutomationBlock({ name: 'Wake up the bedroom', recipe: RECIPE }),
  enabled: true,
  createdAt: NOW - 86_400_000,
  updatedAt: NOW - 3_600_000,
  createdBy: 'admin',
  status: 'running',
  lastChangedAt: NOW - 3_600_000,
}

const capsOf = (id: number): string[] => [id === 301 ? 'cover' : 'switch']

const listAll = build.handlers['deviceManager.listAll']
const all = [...(Array.isArray(listAll) ? listAll : []), ...EXTRA]

export default defineFixtures({
  area: 'build-sentence-emphasis',
  description: 'Automation editor: command sentences with a unit and emphasised names',
  handlers: {
    ...build.handlers,
    'deviceManager.listAll': all,
    'deviceManager.getDevice': (input: { deviceId?: number }) =>
      all.find((d) => d.id === input.deviceId) ?? null,
    // the lamp offers "Turn on", so the command dialog of its step can be opened
    'deviceManager.getBindingsBatch': (input: { deviceIds?: readonly number[] }) =>
      (input.deviceIds ?? []).map((deviceId) => ({
        deviceId,
        entries: capsOf(deviceId).map((capName) => ({ capName })),
      })),
    'deviceManager.search': (input: DeviceSearchInput) =>
      searchDevices(
        {
          listDevices: async () => EXTRA,
          boundCaps: async (ids) => new Map(ids.map((id) => [id, capsOf(id)])),
          fieldsOf: () => null,
          readStatus: async () => ({}),
          listAreas: async () => [],
          integrationLabels: async () => new Map([['int-ha', 'Home']]),
          logger: { warn: () => undefined },
        },
        input,
      ),
    'schedulers.list': [],
    'template.list': [],
    'auth.listLoginMethods': [],
    'coreBlocks.list': { blocks: [BLOCK] },
    'coreBlocks.getTraces': { traces: [], lastError: null },
  },
})
