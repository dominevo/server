// @vitest-environment jsdom
/**
 * A select control's hero card names the CURRENT option on its trigger (never a
 * bare "Change"); an unanswered value says so and never shows the first option.
 */
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { controlFixtures } from '../__fixtures__/wave-e'
import { ControlCard } from '../scenes/control/ControlCard'
import type { ControlCardModel } from '../scenes/control/model'

afterEach(cleanup)

const actions = { onSet: (): void => undefined }

function selectModel(value: string): ControlCardModel {
  const fixture = controlFixtures().find((f) => f.id === 'control-select')
  if (fixture === undefined) throw new Error('fixture missing')
  return {
    ...fixture.model,
    control: { kind: 'select', value, options: ['In casa', 'Fuori', 'Notte'] },
  }
}

describe('a select control card', () => {
  it('shows the current option on the trigger, not "Change"', () => {
    render(<ControlCard model={selectModel('Fuori')} actions={actions} />)
    const trigger = screen.getByTestId('dc-control-select')
    expect(trigger.textContent).toContain('Fuori')
    expect(trigger.textContent).not.toContain('Change')
  })

  it('says the value is unknown when none was read, never the first option', () => {
    render(<ControlCard model={selectModel('')} actions={actions} />)
    const trigger = screen.getByTestId('dc-control-select')
    expect(trigger.textContent).toContain('Unknown')
    expect(trigger.textContent).not.toContain('In casa')
  })
})
