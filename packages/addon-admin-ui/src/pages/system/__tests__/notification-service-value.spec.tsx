/** The condition on a service value in the rule editor (planning#1662): drawn, saved and removed. */
import { NC_CONDITION_CATALOG, type NcConditions } from '@dominevo/types'
import { selectOption } from '@dominevo/ui-library/testing'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { door, doorClient, openDoor } from '../../build/automation/__tests__/service-world'

vi.mock('@dominevo/ui-library', async () => {
  const actual =
    await vi.importActual<typeof import('@dominevo/ui-library')>('@dominevo/ui-library')
  return { ...actual, useSystem: () => ({ trpcClient: doorClient }) }
})

import i18n from '../../../i18n/index'
import { RuleConditionsEditor } from '../NotificationRuleConditions'
import { buildRuleInput, buildRulePatch } from '../rule-form-save'
import { emptyRuleForm, ruleFormProblems } from '../rule-form-state'
import { ruleScopeDraftOf } from '../rule-scope-model'

const CATALOG = NC_CONDITION_CATALOG.filter((d) => d.id === 'serviceValue')
const GATE: NonNullable<NcConditions['serviceValue']> = {
  ref: { service: 'tides', item: 'cove', value: 'sea.level', args: { when: 'tomorrow' } },
  operator: 'gt',
  value: 3,
  unit: 'm',
  whenUnknown: 'skip',
}
const WHEN_UNKNOWN = 'If the value cannot be read'

const onChange = vi.fn()
beforeEach(() => {
  onChange.mockReset()
  openDoor()
})

function editor(conditions: NcConditions, ownerUserId?: string): void {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <RuleConditionsEditor
        classScope={ruleScopeDraftOf<string>(undefined, undefined)}
        onClassScopeChange={() => {}}
        catalog={CATALOG}
        taxonomy={undefined}
        delivery="immediate"
        conditions={conditions}
        savedConditions={undefined}
        deviceIds={[]}
        gateable={[]}
        gateableScenes={[]}
        schedule={undefined}
        cameras={[]}
        fleet={{ state: 'answered', devices: [] }}
        onConditionsChange={onChange}
        onScheduleChange={() => {}}
        {...(ownerUserId === undefined ? {} : { ownerUserId })}
      />
    </QueryClientProvider>,
  )
}
const box = (name: string): Promise<HTMLElement> => screen.findByRole('combobox', { name })

describe('the condition on a service value', () => {
  it('a new one starts from "notify anyway", written in the rule', async () => {
    editor({})
    expect(screen.queryByRole('combobox', { name: WHEN_UNKNOWN })).toBeNull()
    selectOption(await box('Service'), 'tides')
    expect(onChange).toHaveBeenLastCalledWith({
      serviceValue: expect.objectContaining({
        ref: { service: 'tides', value: '' },
        whenUnknown: 'notify',
      }),
    })
  })

  it('opened and left alone it changes nothing; the choice is the stored one', async () => {
    editor({ serviceValue: GATE })
    expect((await box(WHEN_UNKNOWN)).textContent).toContain('Do not notify')
    await screen.findByTestId('service-value-now')
    expect(onChange).not.toHaveBeenCalled()
    selectOption(await box(WHEN_UNKNOWN), 'notify')
    expect(onChange).toHaveBeenLastCalledWith({ serviceValue: { ...GATE, whenUnknown: 'notify' } })
  })

  it('an edit of the comparison keeps the choice', async () => {
    editor({ serviceValue: GATE })
    selectOption(await box('What'), 'moon')
    expect(onChange).toHaveBeenLastCalledWith({
      serviceValue: expect.objectContaining({ value: 'new', whenUnknown: 'skip' }),
    })
  })

  it('is removed as a whole', async () => {
    editor({ serviceValue: GATE, classes: ['person'] })
    fireEvent.click(await screen.findByTestId('nc-service-value-clear'))
    expect(onChange).toHaveBeenLastCalledWith({ classes: ['person'] })
  })
})

describe('the rule of a person', () => {
  it('the person it belongs to may name their own items', async () => {
    editor({ serviceValue: GATE }, 'anna')
    await screen.findByText('Blue cove')
    fireEvent.click(await box('Harbour'))
    expect(await screen.findByText('My pier')).toBeTruthy()
  })

  it('anybody else may only remove it', async () => {
    editor({ serviceValue: GATE }, 'bruno')
    expect(
      await screen.findByText(i18n.t('notificationRules.serviceValue.ownerChanges')),
    ).toBeTruthy()
    expect(screen.queryByRole('combobox')).toBeNull()
    expect(door.describe).not.toHaveBeenCalled()
    fireEvent.click(screen.getByTestId('nc-service-value-clear'))
    expect(onChange).toHaveBeenLastCalledWith({})
  })
})

describe('what a save sends', () => {
  const opened = { ...emptyRuleForm(), name: 'x', conditions: { serviceValue: GATE } }
  const patchOf = (conditions: NcConditions, delivery = opened.delivery) =>
    buildRulePatch(
      buildRuleInput({ ...opened, conditions, delivery }, undefined, NC_CONDITION_CATALOG),
      opened,
      NC_CONDITION_CATALOG,
    ).conditions

  it('the same condition when it was not touched', () => {
    expect(patchOf({ serviceValue: GATE })).toEqual({ serviceValue: GATE })
  })

  it('`null` when it was removed, or when the rule is of a kind that takes none', () => {
    expect(patchOf({})).toEqual({ serviceValue: null })
    expect(patchOf({ serviceValue: GATE }, 'system-event')).toMatchObject({ serviceValue: null })
  })

  it('nothing about it when the rule had none, or the editor could not draw it', () => {
    const input = buildRuleInput({ ...opened, conditions: {} }, undefined, NC_CONDITION_CATALOG)
    const none = { ...opened, conditions: {} }
    expect(buildRulePatch(input, none, NC_CONDITION_CATALOG).conditions).toEqual({})
    expect(buildRulePatch(input, opened, []).conditions).toEqual({})
  })

  it('a condition half chosen is a reason not to save', () => {
    const problem = i18n.t('notificationRules.serviceValue.incomplete')
    expect(ruleFormProblems(opened)).not.toContain(problem)
    const half = { ...GATE, ref: { service: 'tides', value: '' } }
    expect(ruleFormProblems({ ...opened, conditions: { serviceValue: half } })).toContain(problem)
  })
})
