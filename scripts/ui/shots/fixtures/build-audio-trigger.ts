/**
 * Build → Automations editor of an automation started by what a camera HEARS:
 * one audio row naming two labels with a minimum score AND a loud-noise
 * threshold (the rule is "labels OR loud"), so the camera picker, the label
 * chips, the score slider and the dBFS field are on screen (#1123).
 * Open with `--route "/automations?tab=automations&block=blk-audio"`.
 */
import { generateAutomationBlock } from '../../../../packages/types/src/automation/codegen.ts'
import { defineFixtures } from './_define'
import { NOW } from './_time'
import build from './build'

const NAME = 'Turn the hall light on when the kitchen hears glass or an alarm'

const RECIPE = {
  when: {
    kind: 'any' as const,
    children: [
      {
        kind: 'audio' as const,
        deviceId: 101,
        labels: ['alarm', 'glass_breaking'],
        minScore: 0.6,
        loudDbfs: -20,
      },
    ],
  },
  actions: [{ kind: 'wait' as const, seconds: 5 }],
}

const BLOCK = {
  id: 'blk-audio',
  name: NAME,
  code: generateAutomationBlock({ name: NAME, recipe: RECIPE }),
  enabled: true,
  createdAt: NOW - 86_400_000,
  updatedAt: NOW - 3_600_000,
  createdBy: 'admin',
  status: 'running',
  lastChangedAt: NOW - 3_600_000,
}

export default defineFixtures({
  area: 'build-audio-trigger',
  description: 'Build → Automations editor with an audio (camera hears) trigger row',
  handlers: {
    ...build.handlers,
    'coreBlocks.list': { blocks: [BLOCK] },
    'coreBlocks.getTraces': { traces: [], lastError: null },
    'schedulers.list': [],
    'auth.listLoginMethods': [],
    'preferences.get': { rows: [] },
  },
})
