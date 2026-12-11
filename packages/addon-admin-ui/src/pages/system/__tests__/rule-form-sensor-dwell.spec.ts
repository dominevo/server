/**
 * planning#1145 in the admin form: a rule carrying `conditions.sensorDwell`
 * saves it back UNCHANGED, whether or not the hub's served catalog already
 * lists the condition, and the dwell is exclusive with "Notify when".
 */
import { NC_CONDITION_CATALOG, type NcRule } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import {
  buildConditions,
  buildRuleInput,
  droppedConditions,
  emptyRuleForm,
  ruleToForm,
  withLocalConditionDescriptors,
} from '../notification-rules.helpers'

const DWELL = {
  state: 'raised',
  afterSec: 600,
  repeatEverySec: 900,
  maxRepeats: 3,
  notifyOnEnd: true,
} as const

function stored(conditions: NcRule['conditions']): NcRule {
  return {
    id: 'r1',
    name: 'Garage door open',
    enabled: true,
    disabledTargetIds: [],
    delivery: 'device-event',
    conditions,
    targets: [{ targetId: 't1' }],
    media: { attach: 'best' },
    throttle: { cooldownSec: 60, scope: 'rule-device' },
    priority: 3,
    createdBy: 'admin',
    createdAt: 1,
    updatedAt: 2,
  }
}

describe('sensorDwell survives a save through the form', () => {
  const rule = stored({ sensorKinds: ['contact'], sensorDwell: DWELL })

  it('round-trips untouched against the full catalog', () => {
    const input = buildRuleInput(ruleToForm(rule), undefined, NC_CONDITION_CATALOG)
    expect(input.conditions.sensorDwell).toEqual(DWELL)
  })

  it('round-trips against a hub catalog that does not serve the descriptor yet', () => {
    const served = withLocalConditionDescriptors(
      NC_CONDITION_CATALOG.filter((d) => d.id !== 'sensorDwell'),
    )
    const input = buildRuleInput(ruleToForm(rule), undefined, served)
    expect(input.conditions.sensorDwell).toEqual(DWELL)
  })

  it('keeps a minimal dwell (repeat OFF: the optional fields stay absent)', () => {
    const minimal = { state: 'raised', afterSec: 300 } as const
    const input = buildRuleInput(
      ruleToForm(stored({ sensorKinds: ['contact'], sensorDwell: minimal })),
      undefined,
      NC_CONDITION_CATALOG,
    )
    expect(input.conditions.sensorDwell).toStrictEqual(minimal)
  })
})

describe('sensorDwell is pruned where it cannot mean anything', () => {
  it('drops it when a chosen kind has no level, or none is chosen, and says so', () => {
    expect(
      buildConditions(
        { sensorKinds: ['contact', 'doorbell'], sensorDwell: DWELL },
        'device-event',
        NC_CONDITION_CATALOG,
      ),
    ).toEqual({ sensorKinds: ['contact', 'doorbell'] })
    const form = emptyRuleForm('device-event', {
      sensorKinds: ['doorbell'],
      sensorDwell: DWELL,
    })
    expect(droppedConditions(form).map((d) => d.conditionId)).toContain('sensorDwell')
  })

  it('drops "Notify when" when a dwell is set (exclusive)', () => {
    expect(
      buildConditions(
        {
          sensorKinds: ['contact'],
          sensorDwell: DWELL,
          sensorTransition: 'raised',
        },
        'device-event',
        NC_CONDITION_CATALOG,
      ),
    ).toEqual({ sensorKinds: ['contact'], sensorDwell: DWELL })
  })
})
