/**
 * "is one of" in the row of a device: a list as text, shown in the unit the person reads and stored
 * in the base one. What is typed stays as it is until focus leaves.
 */
import { DEFAULT_UNIT_PREFERENCES, UnitPreferencesProvider } from '@dominevo/ui-library'
import { fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@dominevo/ui-library', async () => {
  const actual =
    await vi.importActual<typeof import('@dominevo/ui-library')>('@dominevo/ui-library')
  return { ...actual, useDeviceManagerGetDevice: () => ({ data: undefined }) }
})

import { ListValueInput, type ListValueInputProps } from '../ValueInput'

const TEMPERATURE: NonNullable<ListValueInputProps['field']> = {
  path: 'value',
  kind: 'number',
  quantity: 'temperature',
}

const stored = vi.fn()
beforeEach(() => stored.mockReset())

interface RowProps {
  readonly start: ListValueInputProps['value']
}

function Row({ start }: RowProps) {
  const [value, setValue] = useState(start)
  return (
    <UnitPreferencesProvider value={{ ...DEFAULT_UNIT_PREFERENCES, temperature: 'fahrenheit' }}>
      <ListValueInput
        value={value}
        field={TEMPERATURE}
        onChange={(next) => {
          stored(next)
          setValue(next)
        }}
      />
    </UnitPreferencesProvider>
  )
}

function row(start: ListValueInputProps['value'] = []): HTMLInputElement {
  render(<Row start={start} />)
  return screen.getByRole<HTMLInputElement>('textbox')
}

/** What the browser does on every key, and once on a paste: the whole text of the box, changed. */
const put = (input: HTMLInputElement, text: string): void => {
  fireEvent.change(input, { target: { value: text } })
}
const type = (input: HTMLInputElement, keys: string): void => {
  for (const key of keys) put(input, input.value + key)
}
const backspace = (input: HTMLInputElement): void => put(input, input.value.slice(0, -1))

describe('a list of numbers in the unit the person reads', () => {
  it('shows what is stored in that unit', () => {
    expect(row([0, 20]).value).toBe('32, 68')
  })

  it('is typed with its commas, a decimal and a minus, and stored in the base unit', () => {
    const input = row()
    type(input, '32, 68,')
    expect(input.value).toBe('32, 68,')
    expect(stored).toHaveBeenLastCalledWith([0, 20])
    type(input, ' -40')
    expect(input.value).toBe('32, 68, -40')
    expect(stored).toHaveBeenLastCalledWith([0, 20, -40])
  })

  it('a half typed number is not stored as one', () => {
    const input = row()
    type(input, '32, -')
    expect(input.value).toBe('32, -')
    expect(stored).toHaveBeenLastCalledWith([0])
  })

  it('is deleted key by key, down to nothing', () => {
    const input = row([0, 20])
    backspace(input)
    backspace(input)
    expect(input.value).toBe('32, ')
    expect(stored).toHaveBeenLastCalledWith([0])
    while (input.value !== '') backspace(input)
    expect(input.value).toBe('')
    expect(stored).toHaveBeenLastCalledWith([])
  })

  it('leaving it shows the list as it is stored, with no noise from the conversion', () => {
    const input = row()
    type(input, ' 70.1,, 71 , x,')
    fireEvent.blur(input)
    expect(input.value).toBe('70.1, 71')
  })

  it('takes a pasted list', () => {
    const input = row()
    put(input, '32,68, 212')
    expect(stored).toHaveBeenLastCalledWith([0, 20, 100])
    fireEvent.blur(input)
    expect(input.value).toBe('32, 68, 212')
  })
})
