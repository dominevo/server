/** "When the source ends" in the automation editor: offered from the tree's own triggers (planning#1826). */
import type { AutomationWhen } from '@dominevo/types'
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { sourceEndOfWhen, TriggerRowsProvider, useSourceEnd } from '../trigger-rows-context'

const becomes = (cap: string, fieldPath: string, value: boolean): AutomationWhen => ({
  kind: 'device-becomes',
  deviceId: 5,
  cap,
  fieldPath,
  becomes: value,
})
const MOTION = becomes('motion', 'detected', true)
const LAMP_OFF: AutomationWhen = {
  kind: 'device-is',
  deviceId: 7,
  cap: 'switch',
  fieldPath: 'on',
  operator: 'eq',
  value: false,
}

function Probe() {
  return <span data-testid="end">{useSourceEnd() ?? 'none'}</span>
}

describe('the end of what starts an automation', () => {
  it('is worded from its triggers, whatever states the tree also asks for', () => {
    expect(sourceEndOfWhen(MOTION)).toBe('motion')
    expect(sourceEndOfWhen({ kind: 'all', children: [MOTION, LAMP_OFF] })).toBe('motion')
    expect(sourceEndOfWhen(becomes('contact', 'entryOpen', true))).toBe('closes')
    expect(
      sourceEndOfWhen({ kind: 'any', children: [MOTION, becomes('contact', 'entryOpen', true)] }),
    ).toBe('other')
  })

  it('is none when a trigger never ends, or nothing triggers', () => {
    expect(sourceEndOfWhen({ kind: 'any', children: [MOTION, { kind: 'manual' }] })).toBeNull()
    expect(sourceEndOfWhen(LAMP_OFF)).toBeNull()
  })

  it('reaches a step inside the editor, and is not offered outside an automation', () => {
    const { unmount } = render(
      <TriggerRowsProvider when={MOTION}>
        <Probe />
      </TriggerRowsProvider>,
    )
    expect(screen.getByTestId('end').textContent).toBe('motion')
    unmount()
    render(<Probe />)
    expect(screen.getByTestId('end').textContent).toBe('none')
  })
})
