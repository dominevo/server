/** The condition on a service value in the rule editor (planning#1662): drawn, saved and removed. */
import {
  NC_CONDITION_CATALOG,
  type NcConditions,
  type NcDelivery,
  scheduleForSendTimes,
} from '@dominevo/types'
import { selectOption } from '@dominevo/ui-library/testing'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { door, doorClient, openDoor, TIDES } from '../../build/automation/__tests__/service-world'

vi.mock('@dominevo/ui-library', async () => {
  const actual =
    await vi.importActual<typeof import('@dominevo/ui-library')>('@dominevo/ui-library')
  return { ...actual, useSystem: () => ({ trpcClient: doorClient }) }
})

import i18n from '../../../i18n/index'
import { RuleConditionsEditor } from '../NotificationRuleConditions'
import { buildRuleInput, buildRulePatch } from '../rule-form-save'
import {
  conditionsOfferedOn,
  emptyRuleForm,
  isRuleFormValid,
  type NcRuleFormState,
  ruleFormProblems,
} from '../rule-form-state'
import { NC_DELIVERY_OPTIONS } from '../rule-form-parsers'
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

interface EditorOptions {
  readonly ownerUserId?: string
  readonly delivery?: NcDelivery
}

function editor(
  conditions: NcConditions,
  { delivery = 'immediate', ...options }: EditorOptions = {},
): void {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <RuleConditionsEditor
        classScope={ruleScopeDraftOf<string>(undefined, undefined)}
        onClassScopeChange={() => {}}
        catalog={CATALOG}
        taxonomy={undefined}
        delivery={delivery}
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
        {...options}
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

describe('on a rule about the system', () => {
  const SYSTEM: NcConditions = { systemEvent: { kinds: ['node-offline'] } }

  it('it is offered and edited as on any other rule', async () => {
    editor({ ...SYSTEM, serviceValue: GATE }, { delivery: 'system-event' })
    selectOption(await box(WHEN_UNKNOWN), 'notify')
    expect(onChange).toHaveBeenLastCalledWith({
      ...SYSTEM,
      serviceValue: { ...GATE, whenUnknown: 'notify' },
    })
  })

  it('a rule that speaks only on a schedule is offered it too, and not the active hours', () => {
    const form = {
      ...emptyRuleForm('system-event'),
      conditions: SYSTEM,
      systemEventDelivery: {
        mode: 'summary',
        schedule: scheduleForSendTimes([{ days: [1], minute: 480 }]),
      },
    } satisfies NcRuleFormState
    const offered = [{ id: 'schedule' }, { id: 'serviceValue' }]
    expect(conditionsOfferedOn(form, offered).map(({ id }) => id)).toEqual(['serviceValue'])
    expect(
      conditionsOfferedOn({ ...form, systemEventDelivery: { mode: 'instant' } }, offered),
    ).toEqual(offered)
  })
})

describe('the rule of a person', () => {
  it('a failed question about who is editing is said as such, and it can still be removed', async () => {
    door.me.mockRejectedValue(new Error('down'))
    editor({ serviceValue: GATE }, { ownerUserId: 'anna' })
    expect(
      await screen.findByText(i18n.t('notificationRules.serviceValue.ownerNotRead')),
    ).toBeTruthy()
    expect(screen.queryByText(i18n.t('notificationRules.serviceValue.ownerChanges'))).toBeNull()
    expect(screen.queryByRole('combobox')).toBeNull()
    fireEvent.click(screen.getByTestId('nc-service-value-clear'))
    expect(onChange).toHaveBeenLastCalledWith({})
  })

  it('the person it belongs to may name their own items', async () => {
    editor({ serviceValue: GATE }, { ownerUserId: 'anna' })
    await screen.findByText('Blue cove')
    fireEvent.click(await box('Harbour'))
    expect(await screen.findByText('My pier')).toBeTruthy()
  })

  it('anybody else may only remove it', async () => {
    editor({ serviceValue: GATE }, { ownerUserId: 'bruno' })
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
  const patchOf = (
    conditions: NcConditions,
    delivery: NcDelivery = opened.delivery,
    catalog = NC_CONDITION_CATALOG,
  ) => {
    const form = { ...opened, conditions, delivery }
    return buildRulePatch(buildRuleInput(form, undefined, catalog), form, opened).conditions
  }

  it('the same condition when it was not touched', () => {
    expect(patchOf({ serviceValue: GATE })).toEqual({ serviceValue: GATE })
  })

  it('the same condition when the rule changes its trigger', () => {
    for (const { value } of NC_DELIVERY_OPTIONS) {
      expect(patchOf({ serviceValue: GATE }, value), value).toMatchObject({ serviceValue: GATE })
    }
  })

  it('`null` when it was removed', () => {
    expect(patchOf({})).toEqual({ serviceValue: null })
    expect(patchOf({}, 'system-event')).toMatchObject({ serviceValue: null })
  })

  it('nothing about it when the rule had none, or the editor could not draw it', () => {
    const none = { ...opened, conditions: {} }
    const input = buildRuleInput(none, undefined, NC_CONDITION_CATALOG)
    expect(buildRulePatch(input, none, none).conditions).toEqual({})
    const unknown = NC_CONDITION_CATALOG.filter(({ id }) => id !== 'serviceValue')
    expect(patchOf({ serviceValue: GATE }, 'immediate', unknown)).toEqual({})
  })

  it('a condition half chosen is a reason not to save', () => {
    const problem = i18n.t('automation.serviceIs.incomplete')
    expect(ruleFormProblems(opened)).not.toContain(problem)
    const half = { ...GATE, ref: { service: 'tides', value: '' } }
    expect(ruleFormProblems({ ...opened, conditions: { serviceValue: half } })).toContain(problem)
  })

  it('a missing item or argument is a reason too, in the list and in the verdict', () => {
    const problem = i18n.t('automation.serviceIs.incomplete')
    const sea = { services: [TIDES], complete: true }
    const { item: _item, ...noItem } = GATE.ref
    const { args: _args, ...noArgs } = GATE.ref
    const targets = { targetIds: ['phone'] }
    expect(isRuleFormValid({ ...opened, ...targets }, undefined, new Set(), sea)).toBe(true)
    for (const ref of [noItem, noArgs]) {
      const form = { ...opened, ...targets, conditions: { serviceValue: { ...GATE, ref } } }
      expect(ruleFormProblems(form, undefined, sea)).toContain(problem)
      expect(isRuleFormValid(form, undefined, new Set(), sea)).toBe(false)
    }
  })
})
