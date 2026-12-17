/**
 * The one control that links a numeric step field to a variable: the "{x}"
 * menu lists only the action's number variables, a bound field shows the
 * variable chip instead of the number, and removing the chip returns the
 * literal. Outside an action editor nothing is offered.
 */
import type { NumericInput } from '@dominevo/types'
import { fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import { NumberVariablesProvider, NumericBindField } from '../NumericBindField'

const VARS = [
  { name: 'minutes', hint: 'Minutes to wait' },
  { name: 'tries', hint: 'number' },
]

let latest: NumericInput = 5

function Harness(props: { readonly initial: NumericInput; readonly withVariables: boolean }) {
  const [value, setValue] = useState<NumericInput>(props.initial)
  latest = value
  const field = (
    <NumericBindField label="Wait for" value={value} fallback={5} onChange={setValue}>
      <input aria-label="amount" value={typeof value === 'number' ? value : ''} readOnly />
    </NumericBindField>
  )
  return props.withVariables ? (
    <NumberVariablesProvider variables={VARS}>{field}</NumberVariablesProvider>
  ) : (
    field
  )
}

describe('NumericBindField', () => {
  it('lists the number variables and binds the picked one', async () => {
    render(<Harness initial={5} withVariables />)
    expect(screen.getByLabelText('amount')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Use a variable for Wait for' }))
    fireEvent.click(await screen.findByText(/minutes\s+·\s+Minutes to wait/))
    expect(latest).toEqual({ $var: 'minutes' })
    expect(screen.queryByLabelText('amount')).toBeNull()
    expect(screen.getByText('minutes')).toBeTruthy()
  })

  it('removing the chip returns the fallback literal and the number field', () => {
    render(<Harness initial={{ $var: 'minutes' }} withVariables />)
    expect(screen.queryByLabelText('amount')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /remove|minutes/i }))
    expect(latest).toBe(5)
    expect(screen.getByLabelText('amount')).toBeTruthy()
  })

  it('offers no menu where no variables are declared', () => {
    render(<Harness initial={5} withVariables={false} />)
    expect(screen.queryByRole('button', { name: /variable/i })).toBeNull()
    expect(screen.getByLabelText('amount')).toBeTruthy()
  })
})
