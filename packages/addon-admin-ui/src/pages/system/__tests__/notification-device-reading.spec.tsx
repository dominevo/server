/**
 * planning#1145 slice 6d: the `deviceReading` gate in the admin editor — a
 * device value, a comparison, a number (or a range) in the field's unit. The
 * rule saves through the dialog's Save / Discard, so every edit here is a draft
 * handed to `onConditionsChange`.
 */
import { NC_CONDITION_CATALOG, type NcConditions, type NcRule } from '@dominevo/types'
import { selectOption } from '@dominevo/ui-library/testing'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { withReadingField } from '../notification-device-reading-field'

const WIRE = {
  caps: [
    {
      cap: 'weather',
      fields: [
        { path: 'rainRate', kind: 'number', quantity: 'precipitation-rate' },
        { path: 'condition', kind: 'string' },
        { path: 'lightningCount', kind: 'number' },
      ],
    },
  ],
}

vi.mock('@dominevo/ui-library', async () => {
  const real = await vi.importActual<typeof import('@dominevo/ui-library')>('@dominevo/ui-library')
  return {
    ...real,
    useSystem: () => ({
      trpcClient: {
        zones: { listZones: { query: () => Promise.resolve([]) } },
        pipelineAnalytics: { listEventKinds: { query: () => Promise.resolve([]) } },
        deviceManager: { getWireableFields: { query: () => Promise.resolve(WIRE) } },
      },
    }),
    useDeviceManagerListAll: () => ({ status: 'success', data: [] }),
    useFaceGalleryListIdentities: () => ({ data: [], isLoading: false }),
    usePlateGalleryListPlates: () => ({ data: [], isLoading: false }),
  }
})

// The device → value dialog is its own component with its own specs: here one
// button stands for "the person picked this value".
vi.mock('../../build/automation/FieldPicker', async () => {
  const real = await vi.importActual<typeof import('../../build/automation/FieldPicker')>(
    '../../build/automation/FieldPicker',
  )
  return {
    ...real,
    FieldPicker: (props: {
      onChange: (next: { deviceId: number; cap: string; fieldPath: string }) => void
    }) => (
      <>
        <button
          type="button"
          data-testid="pick-rain"
          onClick={() => props.onChange({ deviceId: 7, cap: 'weather', fieldPath: 'rainRate' })}
        />
        <button
          type="button"
          data-testid="pick-text"
          onClick={() => props.onChange({ deviceId: 7, cap: 'weather', fieldPath: 'condition' })}
        />
      </>
    ),
  }
})

import { RuleConditionsEditor } from '../NotificationRuleConditions'
import { prefillForRule, simulateCaveats } from '../notification-simulate.helpers'
import { ruleScopeDraftOf } from '../rule-scope-model'

const CATALOG = NC_CONDITION_CATALOG.filter((d) => d.id === 'deviceReading')

function renderEditor(conditions: NcConditions): { readonly changes: NcConditions[] } {
  const changes: NcConditions[] = []
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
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
        cameras={[{ id: 101, name: 'Garage' }]}
        fleet={{ state: 'answered', devices: [{ id: 101, name: 'Garage' }] }}
        onConditionsChange={(next) => changes.push(next)}
        onScheduleChange={() => {}}
      />
    </QueryClientProvider>,
  )
  return { changes }
}

const RAINING: NcConditions = {
  deviceReading: { deviceId: 7, cap: 'weather', fieldPath: 'rainRate', operator: 'gt', value: 0 },
}

describe('deviceReading catalog entry', () => {
  it('is served as its own value type, a scope gate on every trigger a gate can narrow', () => {
    expect(CATALOG).toHaveLength(1)
    expect(CATALOG[0]).toMatchObject({ group: 'scope', valueType: 'deviceReading' })
  })
})

describe('RuleConditionsEditor — device reading', () => {
  beforeEach(() => localStorage.clear())

  it('picking a value authors "above 0" on that field and nothing else', () => {
    const { changes } = renderEditor({})
    fireEvent.click(screen.getByTestId('pick-rain'))
    expect(changes).toStrictEqual([RAINING])
  })

  it('renders a stored gate and writes nothing until it is edited', async () => {
    const { changes } = renderEditor(RAINING)
    expect(screen.getByTestId('condition-device-reading')).toBeTruthy()
    expect(await screen.findByLabelText('Value')).toBeTruthy()
    expect(changes).toStrictEqual([])
  })

  it('turns a threshold into a range and back, keeping the number', () => {
    const gate = { ...RAINING.deviceReading!, value: 2 }
    const { changes } = renderEditor({ deviceReading: gate })
    selectOption(screen.getAllByRole('combobox')[0]!, 'between')
    expect(changes[0]?.deviceReading).toMatchObject({ operator: 'between', value: [2, 2] })
  })

  it('a range comes back to a number as its low end', () => {
    const { changes } = renderEditor({
      deviceReading: { ...RAINING.deviceReading!, operator: 'outside', value: [1, 5] },
    })
    selectOption(screen.getAllByRole('combobox')[0]!, 'lt')
    expect(changes[0]?.deviceReading).toMatchObject({ operator: 'lt', value: 1 })
  })

  it('edits the two ends of a range independently', async () => {
    const { changes } = renderEditor({
      deviceReading: { ...RAINING.deviceReading!, operator: 'between', value: [1, 5] },
    })
    // The field's quantity arrives with `getWireableFields`: the bare number
    // input becomes the quantity input, with its unit shown.
    await screen.findAllByText('mm/h')
    const high = await screen.findByLabelText('To')
    fireEvent.change(high, { target: { value: '9' } })
    await waitFor(() => expect(changes.length).toBeGreaterThan(0))
    expect(changes.at(-1)?.deviceReading?.value).toStrictEqual([1, 9])
    expect(await screen.findByLabelText('From')).toBeTruthy()
  })

  it('warns that a non-numeric field can never pass', async () => {
    renderEditor({
      deviceReading: { ...RAINING.deviceReading!, fieldPath: 'condition' },
    })
    expect(await screen.findByTestId('nc-device-reading-not-numeric')).toBeTruthy()
  })

  it('warns on a range whose start is above its end', () => {
    renderEditor({
      deviceReading: { ...RAINING.deviceReading!, operator: 'between', value: [9, 1] },
    })
    expect(screen.getByTestId('nc-device-reading-range-inverted')).toBeTruthy()
  })

  it('removes the gate cleanly', () => {
    const { changes } = renderEditor({ ...RAINING, devices: [101] })
    fireEvent.click(screen.getByTestId('nc-device-reading-clear'))
    expect(changes).toStrictEqual([{ devices: [101] }])
  })
})

function ruleWith(conditions: NcConditions): NcRule {
  return NcRuleFixture(conditions)
}

function NcRuleFixture(conditions: NcConditions): NcRule {
  return {
    id: 'r1',
    name: 'Rain',
    enabled: true,
    delivery: 'immediate',
    conditions,
    targets: [],
    priority: 3,
  } as unknown as NcRule
}

describe('withReadingField', () => {
  it('a different field starts from the default comparison, not the old number and unit', () => {
    const next = withReadingField({ deviceId: 9, cap: 'weather', fieldPath: 'lightningCount' })
    expect(next).toStrictEqual({
      deviceId: 9,
      cap: 'weather',
      fieldPath: 'lightningCount',
      operator: 'gt',
      value: 0,
    })
  })
})

describe('simulate tester — device reading', () => {
  it('names the gate and says an unreadable value is not a false one', () => {
    const caveats = simulateCaveats(ruleWith(RAINING))
    const row = caveats.find((c) => c.conditionId === 'deviceReading')
    expect(row?.note).toContain('#7')
    expect(row?.note).toContain('rainRate')
    expect(row?.note).toContain('> 0')
    expect(row?.note.toLowerCase()).toContain('unreadable')
  })

  it('words a range with both ends and the unit', () => {
    const rule = ruleWith({
      deviceReading: {
        ...RAINING.deviceReading!,
        operator: 'outside',
        value: [10, 20],
        unit: '°C',
      },
    })
    expect(prefillForRule(rule).caveats[0]?.note).toContain('outside [10, 20] °C')
  })

  it('has no row for a rule without the gate', () => {
    expect(simulateCaveats(ruleWith({}))).toStrictEqual([])
  })
})
