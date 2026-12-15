/**
 * A manual run of an automation (planning#1265): the hub-side half.
 *
 * The automation's engine is the generated block, running in its own process; the
 * hub cannot call into it. So the request is one owner-only event naming the block
 * (`AutomationRunRequested`), which the block turns into a run with a `manual`
 * trigger. This function only decides whether the request may be handed over and
 * says why not, by name, when it may not: a disabled automation is refused, never
 * silently dropped. How the run ENDS is the trace it leaves in the run history.
 */
import {
  type AutomationRunNowResult,
  type CoreBlock,
  EventCategory,
  type IEventBus,
  type IScopedLogger,
} from '@dominevo/types'
import { randomUUID } from 'node:crypto'

/** The marker every generated automation block carries (what the Automations tab keys on). */
const AUTOMATION_DECLARATION = 'const AUTOMATION_RECIPE ='

export interface RunNowInput {
  readonly blockId: string
  readonly evaluateConditions: boolean
}

export interface RunNowDeps {
  readonly block: Pick<CoreBlock, 'name' | 'code' | 'enabled' | 'status'> | null
  readonly eventBus: Pick<IEventBus, 'emit'>
  readonly logger: IScopedLogger
}

export function requestAutomationRun(deps: RunNowDeps, input: RunNowInput): AutomationRunNowResult {
  const refuse = (reason: Extract<AutomationRunNowResult, { status: 'refused' }>['reason']) => {
    deps.logger.info('automation manual run refused', {
      meta: { blockId: input.blockId, reason },
    })
    return { status: 'refused', reason } as const
  }
  const { block } = deps
  if (block === null) return refuse('not-found')
  if (!block.code.includes(AUTOMATION_DECLARATION)) return refuse('not-an-automation')
  if (!block.enabled) return refuse('disabled')
  // an enabled block that is not running has no engine to hand the request to
  if (block.status !== 'running') return refuse('not-running')
  deps.eventBus.emit({
    id: randomUUID(),
    timestamp: new Date(),
    source: { type: 'addon', id: 'core-blocks' },
    category: EventCategory.AutomationRunRequested,
    data: { blockId: input.blockId, evaluateConditions: input.evaluateConditions },
  })
  deps.logger.info('automation manual run requested', {
    meta: { blockId: input.blockId, evaluateConditions: input.evaluateConditions },
  })
  return { status: 'requested' }
}
