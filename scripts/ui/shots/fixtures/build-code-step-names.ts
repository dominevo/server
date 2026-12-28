/**
 * Build → Automations editor: what stands beside Save when the code of an automation needs a look.
 * `&block=blk-names`: a "Run code" step names a part of the engine it can no longer reach (a warning,
 * Save stays). `&block=blk-tpl`: the same step in an automation made from a template, whose form has
 * the same warning. `&block=blk-unit`: a quantity in a unit that does not fit, so no code can be generated.
 */
import { generateAutomationBlock } from '../../../../packages/types/src/automation/codegen.ts'
import { replaceRecipeLiteral } from '../../../../packages/types/src/automation/recipe-literal.ts'
import type { AutomationRecipe } from '../../../../packages/types/src/automation/recipe.ts'
import { defineFixtures } from './_define'
import { NOW } from './_time'
import build from './build'

const wait = { kind: 'wait' as const, seconds: 30 }

const block = (id: string, name: string, recipe: AutomationRecipe) => ({
  id,
  name,
  // the literal is what the editor opens; the text around it is any generated one
  code: replaceRecipeLiteral(
    generateAutomationBlock({ name, recipe: { when: { kind: 'manual' }, actions: [wait] } }),
    recipe,
  ),
  enabled: true,
  createdAt: NOW - 86_400_000,
  updatedAt: NOW - 3_600_000,
  createdBy: 'admin',
  status: 'running',
  lastChangedAt: NOW - 3_600_000,
})

const LOST_ACTIONS: AutomationRecipe['actions'] = [
  wait,
  {
    kind: 'code',
    code: "const on = await readField(7, 'switch', 'on')\nif (on) await callCap(7, 'switch', 'toggle')",
  },
]

const TEMPLATE = {
  id: 'tpl-code',
  kind: 'automation',
  name: 'Toggle after a while',
  tags: [],
  payload: {
    version: 1,
    body: { when: { kind: 'manual' }, actions: LOST_ACTIONS },
    inputs: [{ kind: 'duration', key: 'delay', label: 'Delay', min: 1, max: 3600 }],
    bindings: [{ kind: 'value', input: 'delay', path: ['actions', 0, 'seconds'] }],
  },
  createdAt: NOW - 86_400_000,
  updatedAt: NOW - 3_600_000,
}

const BLOCKS = [
  block('blk-names', 'Evening lights', {
    when: { kind: 'manual' },
    actions: LOST_ACTIONS,
  }),
  block('blk-tpl', 'Garden lights', {
    when: { kind: 'manual' },
    actions: LOST_ACTIONS,
    template: { templateId: TEMPLATE.id, values: { delay: 30 } },
  }),
  block('blk-unit', 'Heating at night', {
    when: {
      kind: 'device-is',
      deviceId: 7,
      cap: 'temperature-sensor',
      fieldPath: 'value',
      operator: 'gt',
      value: { value: 20, unit: 'kWh' },
    },
    actions: [wait],
  }),
]

export default defineFixtures({
  area: 'build-code-step-names',
  description:
    'Build → Automations editor with a lost name in a code step, and with no code at all',
  handlers: {
    ...build.handlers,
    'coreBlocks.list': { blocks: BLOCKS },
    'coreBlocks.getTraces': { traces: [], lastError: null },
    'schedulers.list': [],
    // No urgent-alert toast over the notices being shot.
    'alerts.getUnreadCount': 0,
    'alerts.list': [],
    'template.list': [TEMPLATE],
    'template.get': (i: { id: string }) => (i.id === TEMPLATE.id ? TEMPLATE : null),
    'coreBlocks.getTypeDefs': { libs: [] },
    'auth.listLoginMethods': [],
    'preferences.get': { rows: [] },
  },
})
