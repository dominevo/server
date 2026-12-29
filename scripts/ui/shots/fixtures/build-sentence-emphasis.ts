/**
 * Build → automation editor with a cover step and a light step
 * (`/automations?tab=automations&block=blk-sentence`): the step sentences
 * carry the unit of a number and tell device names and values apart from the
 * template words, and a timed "Turn on" says when it goes off. Reuses the `build` area's handlers and adds two devices.
 */
import { generateAutomationBlock } from '../../../../packages/types/src/automation/codegen.ts'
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
const BLIND = { ...BASE, id: 301, stableId: 'cover.bedroom', type: 'cover', name: 'Bedroom blind' }
const LAMP = { ...BASE, id: 302, stableId: 'light.bedroom', type: 'light', name: 'Bedroom lamp' }
const EXTRA = [BLIND, LAMP]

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
    'schedulers.list': [],
    'template.list': [],
    'auth.listLoginMethods': [],
    'coreBlocks.list': { blocks: [BLOCK] },
    'coreBlocks.getTraces': { traces: [], lastError: null },
  },
})
