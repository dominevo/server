import { type CoreBlock, EventCategory, type PendingManualRun } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { requestAutomationRun } from '../automation-run-now.js'
import { recordingLogger } from './fixtures.js'

type BlockFacts = Pick<CoreBlock, 'name' | 'code' | 'enabled' | 'status' | 'lastError'>
const AUTOMATION: BlockFacts = {
  name: 'Feed the cat',
  code: 'const AUTOMATION_RECIPE = {} as const',
  enabled: true,
  status: 'running',
}

async function run(
  block: BlockFacts | null,
  evaluateConditions = true,
  notRunning: string | null = null,
) {
  const requests: Array<{ owner: string; request: PendingManualRun }> = []
  const emitted: Array<{ category: string; data: Record<string, unknown> }> = []
  const log = recordingLogger()
  const result = await requestAutomationRun(
    {
      block,
      notRunning,
      now: () => 777,
      ledger: { requestRun: async (owner, request) => void requests.push({ owner, request }) },
      eventBus: {
        emit: (event: { category: string; data: Record<string, unknown> }) =>
          void emitted.push(event),
      },
      logger: log.logger,
    },
    { blockId: 'b1', evaluateConditions },
  )
  return { result, emitted, requests }
}

describe('requestAutomationRun', () => {
  it('hands an enabled, running automation the request, with the choice about the conditions', async () => {
    const a = await run(AUTOMATION, false)
    expect(a.result).toEqual({ status: 'requested', requestedAt: 777 })
    expect(a.requests).toHaveLength(1)
    expect(a.requests[0]).toMatchObject({
      owner: 'automation:b1',
      request: { requestedAt: 777, evaluateConditions: false },
    })
    expect(a.emitted).toHaveLength(1)
    expect(a.emitted[0]).toMatchObject({
      category: EventCategory.AutomationRunRequested,
      data: { blockId: 'b1', evaluateConditions: false },
    })
  })

  it('refuses a disabled automation by name and sends nothing', async () => {
    const a = await run({ ...AUTOMATION, enabled: false })
    expect(a.result).toEqual({ status: 'refused', reason: 'disabled' })
    expect(a.emitted).toEqual([])
    expect(a.requests).toEqual([])
  })

  it('refuses an enabled automation whose engine is not running', async () => {
    const a = await run({ ...AUTOMATION, status: 'failed' })
    expect(a.result).toEqual({ status: 'refused', reason: 'not-running' })
    expect(a.emitted).toEqual([])
    expect(a.requests).toEqual([])
  })

  it('refuses with the reason what no engine can claim, whatever the stored status says', async () => {
    const a = await run(AUTOMATION, true, 'the shared automation host does not answer')
    expect(a.result).toEqual({
      status: 'refused',
      reason: 'not-running',
      detail: 'the shared automation host does not answer',
    })
    expect(a.requests).toEqual([])
    const waiting = await run({ ...AUTOMATION, status: 'starting', lastError: 'waiting' })
    expect(waiting.result).toMatchObject({ reason: 'not-running', detail: 'waiting' })
  })

  it('refuses a plain script and an unknown block', async () => {
    expect((await run({ ...AUTOMATION, code: 'export default () => {}' })).result).toEqual({
      status: 'refused',
      reason: 'not-an-automation',
    })
    expect((await run(null)).result).toEqual({ status: 'refused', reason: 'not-found' })
  })
})
