/**
 * The log of the notification centre and a personal rule with a service condition (planning#1662):
 * what it did is not written, a problem is written without naming it.
 */
import type { NcRule } from '@dominevo/types'
import { NcRuleSchema } from '@dominevo/types'
import { beforeEach, describe, expect, it } from 'vitest'
import { makeLogRecorder } from '../../pipeline-analytics/__tests__/test-helpers.js'
import { deliverWithheld, withheldLogger } from '../withheld-logger.js'
import { COVE, ruleInput, T0 } from './support/tides-world.js'

const rule = (id: string, name: string, ownerUserId?: string): NcRule =>
  NcRuleSchema.parse({
    ...ruleInput(COVE),
    id,
    name,
    createdBy: 'x',
    createdAt: T0,
    updatedAt: T0,
    ...(ownerUserId === undefined ? {} : { ownerUserId }),
  })

const RULES = [rule('rule-hers', 'Hers', 'anna'), rule('rule-house', 'House')]
let log: ReturnType<typeof makeLogRecorder>
let logger: ReturnType<typeof withheldLogger>
beforeEach(() => {
  log = makeLogRecorder()
  logger = withheldLogger(log.logger, () => RULES)
})

describe('a line that names her rule', () => {
  it('is not written when it tells what the rule did, however deep the name is', () => {
    logger.info('sent', { meta: { ruleId: 'rule-hers' } })
    logger.debug('sent', { meta: { rows: [{ key: 'rule-hers:t1:a' }] } })
    logger
      .child('drain')
      .withTags({ deviceId: 1 })
      .info('sent', { meta: { id: 'rule-hers:t1' } })
    expect(log.entries).toEqual([])
  })

  it('is written without the name when it is a problem', () => {
    const tags = { deviceId: 1 }
    logger.warn('failed', { tags, meta: { ruleId: 'rule-hers', rule: 'Hers', attempts: 3 } })
    const meta = { ruleId: 'withheld', rule: 'withheld', attempts: 3 }
    expect(log.entries).toEqual([{ level: 'warn', message: 'failed', extras: { tags, meta } }])
  })
})

it('a line about another rule, or about none, is untouched', () => {
  const extras = { meta: { ruleId: 'rule-house' } }
  logger.info('sent', extras)
  logger.info('drained')
  expect(log.entries).toEqual([
    { level: 'info', message: 'sent', extras },
    { level: 'info', message: 'drained' },
  ])
})

describe('while a delivery runs', () => {
  const deliver = async (): Promise<void> => {
    await Promise.resolve()
    logger.info('no picture')
    logger.error('no answer', { meta: { rowId: 'gone-rule:t1' } })
  }

  it('a step of hers that does not know its rule says nothing, the rule deleted included', async () => {
    const payload = { gateOwner: 'anna', ruleName: 'Gone' }
    await deliverWithheld({ ruleId: 'gone-rule', payload }, deliver)
    expect(log.entries).toEqual([
      { level: 'error', message: 'no answer', extras: { meta: { rowId: 'withheld' } } },
    ])
  })

  it('one of another rule is logged as ever', async () => {
    await deliverWithheld({ ruleId: 'gone-rule', payload: { ruleName: 'Gone' } }, deliver)
    expect(log.entries).toHaveLength(2)
  })
})
