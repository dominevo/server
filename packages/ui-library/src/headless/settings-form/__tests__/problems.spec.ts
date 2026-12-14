import { describe, expect, it } from 'vitest'
import { DEVICE_AGGREGATE_FIXTURE } from '../fixtures'
import { collectFormProblems } from '../problems'
import { planSettingsForm } from '../form-plan'

const plan = planSettingsForm(
  DEVICE_AGGREGATE_FIXTURE,
  {},
  { registry: { text: true, number: true, boolean: true, select: true }, isAdmin: true },
)

describe('collectFormProblems', () => {
  it('names a broken rule under the field label, group children included', () => {
    expect(collectFormProblems(plan, { name: { code: 'required' } }, {})).toEqual([
      { key: 'name', label: 'Name', error: { code: 'required' } },
    ])
  })

  it('lists a refused write, and lets a broken rule win for the same key', () => {
    const problems = collectFormProblems(
      plan,
      { fps: { code: 'above-max', limit: 30 } },
      { fps: 'asleep', sensitivity: 'refused' },
    )
    expect(problems.map((p) => [p.key, p.error?.code, p.writeMessage])).toEqual([
      ['fps', 'above-max', undefined],
      ['sensitivity', undefined, 'refused'],
    ])
  })
})
