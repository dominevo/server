/**
 * A manual run of an automation (planning#1265): the hub-side half.
 *
 * The automation's engine is the generated block, running in its own process; the
 * hub cannot call into it. The request is written DURABLY into the block's run
 * ledger (a pending request with a TTL) and announced with one owner-only event
 * (`AutomationRunRequested`). The event is only the fast path: events may be dropped,
 * so the block also claims pending requests at start. A claim consumes the request,
 * so the event and the boot claim never run it twice. This function decides whether
 * the request may be handed over and says why not, by name, when it may not: a
 * disabled automation is refused, never silently dropped. How the run ENDS is the
 * trace it leaves in the run history.
 */
import {
  type AutomationRunNowResult,
  type CoreBlock,
  EventCategory,
  type IEventBus,
  type IScopedLogger,
} from '@dominevo/types'
import { randomUUID } from 'node:crypto'
import { automationOwner, type RunsLedger } from './runs-ledger.js'

/** The marker every generated automation block carries (what the Automations tab keys on). */
const AUTOMATION_DECLARATION = 'const AUTOMATION_RECIPE ='

export interface RunNowInput {
  readonly blockId: string
  readonly evaluateConditions: boolean
}

export interface RunNowDeps {
  readonly block: Pick<CoreBlock, 'name' | 'code' | 'enabled' | 'status' | 'lastError'> | null
  /** Why nothing runs it now, whatever its stored status says (D1339). */
  readonly notRunning?: string | null
  readonly eventBus: Pick<IEventBus, 'emit'>
  readonly ledger: Pick<RunsLedger, 'requestRun'>
  readonly now?: () => number
  readonly logger: IScopedLogger
}

export async function requestAutomationRun(
  deps: RunNowDeps,
  input: RunNowInput,
): Promise<AutomationRunNowResult> {
  const refuse = (
    reason: Extract<AutomationRunNowResult, { status: 'refused' }>['reason'],
    detail?: string,
  ) => {
    deps.logger.info('automation manual run refused', {
      meta: { blockId: input.blockId, reason, ...(detail === undefined ? {} : { detail }) },
    })
    return { status: 'refused', reason, ...(detail === undefined ? {} : { detail }) } as const
  }
  const { block } = deps
  if (block === null) return refuse('not-found')
  if (!block.code.includes(AUTOMATION_DECLARATION)) return refuse('not-an-automation')
  if (!block.enabled) return refuse('disabled')
  // an enabled block that is not running has no engine to hand the request to
  const why = deps.notRunning ?? null
  if (why !== null) return refuse('not-running', why)
  if (block.status !== 'running') return refuse('not-running', block.lastError)
  const requestedAt = (deps.now ?? Date.now)()
  const requestId = randomUUID()
  await deps.ledger.requestRun(automationOwner(input.blockId), {
    requestId,
    requestedAt,
    evaluateConditions: input.evaluateConditions,
  })
  deps.eventBus.emit({
    id: requestId,
    timestamp: new Date(),
    source: { type: 'addon', id: 'core-blocks' },
    category: EventCategory.AutomationRunRequested,
    data: { blockId: input.blockId, evaluateConditions: input.evaluateConditions },
  })
  deps.logger.info('automation manual run requested', {
    meta: { blockId: input.blockId, evaluateConditions: input.evaluateConditions },
  })
  return { status: 'requested', requestedAt }
}
