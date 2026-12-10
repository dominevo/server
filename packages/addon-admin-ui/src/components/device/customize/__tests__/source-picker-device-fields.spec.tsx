// @vitest-environment jsdom
/**
 * The wireable-field list of an assignment picker renders through
 * `SelectorInlineList`: one option per wireable field with its live reading,
 * Enter / click picks it, a field the target cannot take is not listed.
 */
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PickerDevice, PickerFieldRow } from '../source-picker-model'

const DEVICE: PickerDevice = {
  id: 7,
  name: 'Heater',
  addonId: 'a',
  stableId: 's',
  location: null,
  type: 'heater',
  parentDeviceId: null,
}

const rows: PickerFieldRow[] = []

vi.mock('../source-picker-model', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../source-picker-model')>()
  return {
    ...actual,
    liveWireableCatalog: () => ({ caps: [] }),
    pickerFieldRows: () => rows,
    formatLiveValue: (value: unknown) => `<${String(value)}>`,
  }
})

vi.mock('@dominevo/ui-library', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@dominevo/ui-library')>()
  return {
    ...actual,
    useDeviceManagerGetWireableFields: () => ({ status: 'success', data: { caps: [] } }),
    useDeviceStateGetSnapshot: () => ({ status: 'success', data: {} }),
    DeviceName: () => <span>Heater</span>,
  }
})

const { DeviceFields } = await import('../source-picker-device-fields')

function row(cap: string, path: string, value: unknown, withSource = true): PickerFieldRow {
  return {
    cap,
    path,
    kind: 'number',
    value,
    source: withSource
      ? { kind: 'from', source: { addonId: 'a', stableId: 's' }, cap, fieldPath: path }
      : null,
  }
}

describe('DeviceFields', () => {
  beforeEach(() => {
    rows.length = 0
    rows.push(row('temp', 'current', 21), row('temp', 'target', 23), row('x', 'hidden', 1, false))
  })

  it('lists the wireable fields as options with their reading, and hides the others', () => {
    render(<DeviceFields device={DEVICE} targetKind="number" onPick={vi.fn()} onBack={vi.fn()} />)
    const options = screen.getAllByRole('option')
    expect(options.map((o) => o.textContent)).toEqual(['temp.current<21>', 'temp.target<23>'])
  })

  it('picks a field on click and marks the selected one', () => {
    const onPick = vi.fn()
    render(
      <DeviceFields
        device={DEVICE}
        targetKind="number"
        selected={{ cap: 'temp', path: 'target' }}
        onPick={onPick}
        onBack={vi.fn()}
      />,
    )
    expect(screen.getAllByRole('option')[1]?.getAttribute('aria-selected')).toBe('true')
    const first = screen.getAllByRole('option')[0]
    if (first !== undefined) fireEvent.click(first)
    expect(onPick).toHaveBeenCalledTimes(1)
    expect(onPick.mock.calls[0]?.[0]).toMatchObject({ cap: 'temp', path: 'current' })
  })

  it('says so, localised, when the device has no pickable field', () => {
    rows.length = 0
    render(<DeviceFields device={DEVICE} targetKind="number" onPick={vi.fn()} onBack={vi.fn()} />)
    expect(screen.queryAllByRole('option')).toHaveLength(0)
    expect(screen.getByText(/noFields|no fields you can pick/i)).toBeTruthy()
  })
})
