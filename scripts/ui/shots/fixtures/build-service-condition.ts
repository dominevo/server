/**
 * Build → Automations editor with conditions on service values.
 * `blk-service`: a forecast, and a yes or no over every item. `blk-service-trouble`: a value that is
 * too old, a removed place and a service that is not there.
 * Open with `--route "/automations?tab=automations&block=blk-service"`.
 */
import { generateAutomationBlock } from '../../../../packages/types/src/automation/codegen.ts'
import type { AutomationStateLeaf } from '../../../../packages/types/src/automation/when.ts'
import { defineFixtures } from './_define'
import { serviceHandlers } from './_services'
import { NOW } from './_time'
import lock from './build-lock-condition'

const GOOD: readonly AutomationStateLeaf[] = [
  {
    kind: 'service-is',
    ref: { service: 'weather', item: 'lake', value: 'rain.chance', args: { when: 'next-3-hours' } },
    operator: 'gt',
    value: 60,
    unit: '%',
  },
  {
    kind: 'service-is',
    ref: { service: 'calendars', value: 'event.now' },
    operator: 'eq',
    value: true,
  },
]

const TROUBLED: readonly AutomationStateLeaf[] = [
  {
    kind: 'service-is',
    ref: { service: 'tides', value: 'high' },
    operator: 'eq',
    value: true,
  },
  {
    kind: 'service-is',
    ref: { service: 'weather', item: 'gone', value: 'now.condition' },
    operator: 'eq',
    value: 'rain',
  },
  {
    kind: 'service-is',
    ref: { service: 'weather', item: 'hill', value: 'now.temperature' },
    operator: 'lt',
    value: 4,
    unit: '°C',
  },
]

function block(
  id: string,
  name: string,
  rows: readonly AutomationStateLeaf[],
): Record<string, unknown> {
  const recipe = {
    when: { kind: 'all' as const, children: [...rows, { kind: 'interval' as const, minutes: 60 }] },
    actions: [{ kind: 'wait' as const, seconds: 5 }],
    runMode: { mode: 'cooldown' as const, minutes: 60 },
  }
  return {
    id,
    name,
    code: generateAutomationBlock({ name, recipe }),
    enabled: true,
    createdAt: NOW - 86_400_000,
    updatedAt: NOW - 3_600_000,
    createdBy: 'admin',
    status: 'running',
    lastChangedAt: NOW - 3_600_000,
  }
}

export default defineFixtures({
  area: 'build-service-condition',
  description: 'Build → Automations editor with conditions on service values',
  handlers: {
    ...lock.handlers,
    ...serviceHandlers,
    'alerts.getUnreadCount': 0,
    'alerts.list': [],
    'coreBlocks.list': {
      blocks: [
        block('blk-service', 'Bring the cushions in', GOOD),
        block('blk-service-trouble', 'Close the shutters', TROUBLED),
      ],
    },
  },
})
