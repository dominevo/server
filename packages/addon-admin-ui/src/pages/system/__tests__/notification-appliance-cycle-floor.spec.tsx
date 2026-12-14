/**
 * planning#1224 in the admin editor: the appliance-cycle floor (minutes in,
 * seconds stored; blank = absent) and the "send as written" switch on a
 * scheduled send — and that saving either keeps the REST of the rule.
 */
import {
  NC_CONDITION_CATALOG,
  scheduleForSendTimes,
  type NcConditions,
  type NcRule,
  type NcSystemEventDelivery,
} from '@dominevo/types'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@dominevo/ui-library', async () => {
  const real = await vi.importActual<typeof import('@dominevo/ui-library')>('@dominevo/ui-library')
  return {
    ...real,
    useSystem: () => ({
      trpcClient: {
        zones: { listZones: { query: () => Promise.resolve([]) } },
        pipelineAnalytics: {
          listEventKinds: { query: () => Promise.resolve([]) },
        },
        notificationRules: { previewStateSummary: { mutate: vi.fn() } },
      },
    }),
    useFaceGalleryListIdentities: () => ({ data: [], isLoading: false }),
    usePlateGalleryListPlates: () => ({ data: [], isLoading: false }),
  }
})

import { RuleConditionsEditor } from '../NotificationRuleConditions'
import { SystemEventDeliveryField } from '../NotificationSystemEventDelivery'
import { withSummaryGrouping, withSummarySchedule } from '../notification-system-event-delivery'
import { buildConditions, buildRuleInput, ruleToForm } from '../notification-rules.helpers'
import { ruleScopeDraftOf } from '../rule-scope-model'

const CYCLE = NC_CONDITION_CATALOG.filter((d) => d.id === 'applianceCycle')

function renderEditor(conditions: NcConditions): {
  readonly changes: NcConditions[]
} {
  const changes: NcConditions[] = []
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <RuleConditionsEditor
        classScope={ruleScopeDraftOf<string>(undefined, undefined)}
        onClassScopeChange={() => {}}
        catalog={CYCLE}
        taxonomy={undefined}
        delivery="device-event"
        conditions={conditions}
        savedConditions={undefined}
        deviceIds={[7]}
        gateable={[]}
        gateableScenes={[]}
        schedule={undefined}
        cameras={[]}
        fleet={{ state: 'answered', devices: [] }}
        onConditionsChange={(next) => changes.push(next)}
        onScheduleChange={() => {}}
      />
    </QueryClientProvider>,
  )
  return { changes }
}

const BASE: NcConditions = {
  sensorKinds: ['appliance-cycle'],
  sensorTransition: 'cleared',
}

describe('the cycle floor editor', () => {
  it('is offered only for an appliance cycle', () => {
    renderEditor({ sensorKinds: ['contact'] })
    expect(screen.queryByTestId('condition-appliance-cycle')).toBeNull()
  })

  it('is offered, and kept, on a rule with no sensorKinds filter', () => {
    renderEditor({})
    expect(screen.getByTestId('condition-appliance-cycle')).toBeInTheDocument()
    const floor = { applianceCycle: { minDurationSec: 300 } }
    expect(buildConditions(floor, 'device-event', NC_CONDITION_CATALOG)).toEqual(floor)
  })

  it('a typed 0 min keeps minDurationSec: 0', () => {
    const { changes } = renderEditor(BASE)
    fireEvent.change(screen.getByTestId('appliance-cycle-duration-minutes'), {
      target: { value: '0' },
    })
    expect(changes).toStrictEqual([{ ...BASE, applianceCycle: { minDurationSec: 0 } }])
  })

  it('minutes are stored as seconds, and the rest of the conditions is kept', () => {
    const { changes } = renderEditor(BASE)
    fireEvent.change(screen.getByTestId('appliance-cycle-duration-minutes'), {
      target: { value: '45' },
    })
    expect(changes).toStrictEqual([{ ...BASE, applianceCycle: { minDurationSec: 2700 } }])
  })

  it('energy alone writes only minEnergyKwh; emptying it removes the whole key (never 0)', () => {
    const { changes } = renderEditor({
      ...BASE,
      applianceCycle: { minEnergyKwh: 0.4 },
    })
    fireEvent.change(screen.getByTestId('appliance-cycle-min-energy'), {
      target: { value: '' },
    })
    expect(changes).toStrictEqual([BASE])
  })

  it('a typed 0 is kept as 0', () => {
    const { changes } = renderEditor(BASE)
    fireEvent.change(screen.getByTestId('appliance-cycle-min-energy'), {
      target: { value: '0' },
    })
    expect(changes).toStrictEqual([{ ...BASE, applianceCycle: { minEnergyKwh: 0 } }])
  })

  it('a negative is refused with a message and writes nothing', () => {
    const { changes } = renderEditor(BASE)
    fireEvent.change(screen.getByTestId('appliance-cycle-min-energy'), {
      target: { value: '-3' },
    })
    expect(changes).toStrictEqual([])
    expect(screen.getByTestId('appliance-cycle-error')).toBeInTheDocument()
  })
})

function stored(conditions: NcConditions, extra: Partial<NcRule> = {}): NcRule {
  return {
    id: 'r1',
    name: 'Washer done',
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
    ...extra,
  }
}

describe('saving sends the whole rule (the hub clobbers conditions on a partial patch)', () => {
  const rich: NcConditions = {
    ...BASE,
    applianceCycle: { minDurationSec: 600, minEnergyKwh: 0.2 },
  }

  it('an untouched floor round-trips with every other condition', () => {
    const input = buildRuleInput(ruleToForm(stored(rich)), undefined, NC_CONDITION_CATALOG)
    expect(input.conditions).toEqual(rich)
  })

  it('editing the floor keeps the other conditions and the rest of the rule', () => {
    const form = ruleToForm(stored(rich, { priority: 4 }))
    const edited = {
      ...form,
      conditions: {
        ...form.conditions,
        applianceCycle: { minDurationSec: 60 },
      },
    }
    const input = buildRuleInput(edited, undefined, NC_CONDITION_CATALOG)
    expect(input.conditions).toEqual({
      ...rich,
      applianceCycle: { minDurationSec: 60 },
    })
    expect(input.priority).toBe(4)
    expect(input.targets).toEqual([{ targetId: 't1' }])
  })

  it('an empty floor is not sent, and a floor on a non-cycle rule is pruned', () => {
    expect(
      buildConditions({ ...BASE, applianceCycle: {} }, 'device-event', NC_CONDITION_CATALOG),
    ).toEqual(BASE)
    expect(
      buildConditions(
        { sensorKinds: ['contact'], applianceCycle: { minDurationSec: 5 } },
        'device-event',
        NC_CONDITION_CATALOG,
      ),
    ).toEqual({ sensorKinds: ['contact'] })
  })
})

const EIGHT = scheduleForSendTimes([{ days: [1, 2, 3, 4, 5], minute: 480 }])
const MODES: NcSystemEventDelivery = {
  mode: 'modes',
  onActivation: false,
  onDeactivation: false,
  onSchedule: { schedule: EIGHT, grouping: 'section' },
}

function renderDelivery(value: NcSystemEventDelivery): ReturnType<typeof vi.fn> {
  const onChange = vi.fn()
  render(
    <QueryClientProvider client={new QueryClient()}>
      <SystemEventDeliveryField
        value={value}
        family="system"
        kinds={['device-battery-low']}
        onChange={onChange}
        draft={() =>
          buildRuleInput({
            ...ruleToForm(stored({})),
            delivery: 'system-event',
          })
        }
      />
    </QueryClientProvider>,
  )
  return onChange
}

describe('"send as written" on a scheduled send', () => {
  it('on writes verbatim: true; off removes the key (never false)', () => {
    const onChange = renderDelivery(MODES)
    const toggle = screen.getByTestId('rule-delivery-verbatim')
    expect(toggle).toHaveAttribute('aria-checked', 'false')
    fireEvent.click(toggle)
    expect(onChange).toHaveBeenLastCalledWith({
      ...MODES,
      onSchedule: { ...MODES.onSchedule, verbatim: true },
    })
  })

  it('reads a stored verbatim, and switching it off drops the key', () => {
    const on: NcSystemEventDelivery = {
      ...MODES,
      onSchedule: { schedule: EIGHT, grouping: 'section', verbatim: true },
    }
    const onChange = renderDelivery(on)
    const toggle = screen.getByTestId('rule-delivery-verbatim')
    expect(toggle).toHaveAttribute('aria-checked', 'true')
    fireEvent.click(toggle)
    expect(onChange).toHaveBeenLastCalledWith(MODES)
  })

  it('editing the send times or the grouping keeps verbatim', () => {
    const on = {
      ...MODES,
      onSchedule: {
        schedule: EIGHT,
        grouping: 'section' as const,
        verbatim: true as const,
      },
    }
    const other = scheduleForSendTimes([{ days: [1], minute: 600 }])
    expect(withSummarySchedule(on, other).onSchedule?.verbatim).toBe(true)
    expect(withSummaryGrouping(on, 'rule').onSchedule?.verbatim).toBe(true)
  })
})
