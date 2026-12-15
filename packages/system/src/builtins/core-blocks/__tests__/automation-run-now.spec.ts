import { type CoreBlock, EventCategory } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { requestAutomationRun } from '../automation-run-now.js'
import { recordingLogger } from './fixtures.js'

type BlockFacts = Pick<CoreBlock, 'name' | 'code' | 'enabled' | 'status'>
const AUTOMATION: BlockFacts = {
  name: 'Feed the cat',
  code: 'const AUTOMATION_RECIPE = {} as const',
  enabled: true,
  status: 'running',
}

function run(block: BlockFacts | null, evaluateConditions = true) {
  const emitted: Array<{ category: string; data: Record<string, unknown> }> = []
  const log = recordingLogger()
  const result = requestAutomationRun(
    { block, eventBus: { emit: (event: { category: string; data: Record<string, unknown> }) => void emitted.push(event) }, logger: log.logger },
    { blockId: 'b1', evaluateConditions },
  )
  return { result, emitted }
}

describe('requestAutomationRun', () => {
  it('hands an enabled, running automation the request, with the choice about the conditions', () => {
    const a = run(AUTOMATION, false)
    expect(a.result).toEqual({ status: 'requested' })
    expect(a.emitted).toHaveLength(1)
    expect(a.emitted[0]).toMatchObject({
      category: EventCategory.AutomationRunRequested,
      data: { blockId: 'b1', evaluateConditions: false },
    })
  })

  it('refuses a disabled automation by name and sends nothing', () => {
    const a = run({ ...AUTOMATION, enabled: false })
    expect(a.result).toEqual({ status: 'refused', reason: 'disabled' })
    expect(a.emitted).toEqual([])
  })

  it('refuses an enabled automation whose engine is not running', () => {
    const a = run({ ...AUTOMATION, status: 'failed' })
    expect(a.result).toEqual({ status: 'refused', reason: 'not-running' })
    expect(a.emitted).toEqual([])
  })

  it('refuses a plain script and an unknown block', () => {
    expect(run({ ...AUTOMATION, code: 'export default () => {}' }).result).toEqual({
      status: 'refused',
      reason: 'not-an-automation',
    })
    expect(run(null).result).toEqual({ status: 'refused', reason: 'not-found' })
  })
})
