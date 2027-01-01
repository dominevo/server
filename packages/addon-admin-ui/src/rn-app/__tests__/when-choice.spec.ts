/** The conditions the phone can say, told from those only the web page can. */
import type { AutomationWhen } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { whenChoiceOf, whenOfChoice } from '../edit/when-choice'

const night: AutomationWhen = { kind: 'time-is', preset: 'night' }

describe('whenChoiceOf', () => {
  it('reads no condition, and one that limits nothing, as always', () => {
    expect(whenChoiceOf(undefined)).toBe('always')
    expect(whenChoiceOf({ kind: 'all', children: [{ kind: 'any', children: [] }] })).toBe('always')
  })

  it('reads the two sun windows, alone or as the one thing of a group', () => {
    expect(whenChoiceOf(night)).toBe('night')
    expect(whenChoiceOf({ kind: 'any', children: [{ kind: 'time-is', preset: 'day' }] })).toBe(
      'day',
    )
  })

  it('reads back what it writes', () => {
    expect(whenChoiceOf(whenOfChoice('day'))).toBe('day')
    expect(whenChoiceOf(whenOfChoice('night'))).toBe('night')
    expect(whenOfChoice('always')).toBeUndefined()
  })

  it('does not claim a window with days, a second condition, a negation or a device', () => {
    expect(whenChoiceOf({ kind: 'time-is', preset: 'night', days: ['mon'] })).toBeNull()
    expect(whenChoiceOf({ kind: 'all', children: [night, night] })).toBeNull()
    expect(whenChoiceOf({ kind: 'not', child: night })).toBeNull()
    expect(whenChoiceOf({ kind: 'device-fault-is', deviceId: 1, codes: [] })).toBeNull()
    expect(whenChoiceOf(Object.assign({ groupOfLater: 1 }, whenOfChoice('day')))).toBeNull()
  })
})
