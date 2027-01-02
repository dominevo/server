import type { OnForSpec } from '@dominevo/types'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { canTurnOff, sourceEndWordsOf } from '../turn-off'
import { TurnOffField, type TurnOffFieldProps } from '../TurnOffField'

function mount(value: OnForSpec | undefined, over: Partial<TurnOffFieldProps> = {}) {
  const onChange = vi.fn<(next: OnForSpec | undefined) => void>()
  render(<TurnOffField value={value} byArea={false} testId="off" onChange={onChange} {...over} />)
  const toggle = () => fireEvent.click(screen.getByTestId('off'))
  const choices = () => {
    toggle()
    const names = screen.getAllByRole('option').map((o) => o.textContent)
    toggle()
    return names
  }
  const pick = (name: string) => {
    toggle()
    fireEvent.click(screen.getByRole('option', { name }))
  }
  return { onChange, choices, pick }
}

describe('TurnOffField', () => {
  it('never is no time at all: no fields, and choosing a time starts from five minutes', () => {
    const { onChange, choices, pick } = mount(undefined)
    expect(choices()).toEqual(['Never', 'After a time'])
    expect(screen.queryByTestId('off-for-minutes')).toBeNull()
    pick('After a time')
    expect(onChange).toHaveBeenCalledWith({ seconds: 300 })
  })

  it('back to never drops the time', () => {
    const { onChange, pick } = mount({ seconds: 60 })
    pick('Never')
    expect(onChange).toHaveBeenCalledWith(undefined)
  })

  it('the empty area is offered when an area starts it, and keeps the time already set', () => {
    const { onChange, choices, pick } = mount({ seconds: 60 }, { byArea: true })
    expect(choices()).toEqual(['Never', 'After a time', 'When the area is empty'])
    pick('When the area is empty')
    expect(onChange).toHaveBeenCalledWith({ seconds: 60, whenAreaEmpty: true })
  })

  it('an empty area already stored stays readable where it is not offered', () => {
    expect(mount({ seconds: 60, whenAreaEmpty: true }).choices()).toContain(
      'When the area is empty',
    )
  })

  it('the end of the source is offered when a two-state reading starts it, in its own words', () => {
    const { onChange, choices, pick } = mount({ seconds: 60 }, { bySource: 'motion' })
    expect(choices()).toEqual(['Never', 'After a time', 'When motion ends'])
    pick('When motion ends')
    expect(onChange).toHaveBeenCalledWith({ seconds: 60, whenSourceEnds: true })
  })

  it.each([
    ['closes', 'When it closes again'],
    ['other', 'When it goes back to how it was'],
  ] as const)('a source that %s is offered as "%s"', (bySource, label) => {
    expect(mount({ seconds: 60 }, { bySource }).choices()).toEqual([
      'Never',
      'After a time',
      label,
    ])
  })

  it('from the end of the source, "after a time" drops the choice and keeps the time', () => {
    const { onChange, pick } = mount({ seconds: 5, whenSourceEnds: true }, { bySource: 'motion' })
    expect(screen.getByTestId('off-for-seconds')).toHaveProperty('value', '5')
    pick('After a time')
    expect(onChange).toHaveBeenCalledWith({ seconds: 5 })
  })

  it('an end of the source already stored stays readable where it is not offered', () => {
    expect(mount({ seconds: 60, whenSourceEnds: true }).choices()).toContain(
      'When it goes back to how it was',
    )
  })

  it('the words of the end follow what the sources are, and only two-state sources have one', () => {
    const becomes = (cap: string, fieldPath: string, value: boolean | string) => ({
      kind: 'device-becomes',
      deviceId: 1,
      cap,
      fieldPath,
      becomes: value,
    })
    const motion = becomes('motion', 'detected', true)
    const door = becomes('contact', 'entryOpen', true)
    expect(sourceEndWordsOf([motion])).toBe('motion')
    expect(sourceEndWordsOf([door])).toBe('closes')
    // a door that closes does not "close again", and a mix has no word of its own
    expect(sourceEndWordsOf([becomes('contact', 'entryOpen', false)])).toBe('other')
    expect(sourceEndWordsOf([motion, door])).toBe('other')
    expect(sourceEndWordsOf([becomes('switch', 'on', true)])).toBe('other')
    expect(sourceEndWordsOf([])).toBeNull()
    expect(sourceEndWordsOf([motion, { kind: 'device-fired', deviceId: 2 }])).toBeNull()
    expect(sourceEndWordsOf([becomes('lock-control', 'state', 'open')])).toBeNull()
  })

  it('a time over what the device may be on for is not drafted, and the start fits it', () => {
    const { onChange } = mount({ seconds: 60 }, { maxSeconds: 120 })
    fireEvent.change(screen.getByTestId('off-for-minutes'), { target: { value: '9' } })
    expect(onChange).not.toHaveBeenCalled()
    fireEvent.change(screen.getByTestId('off-for-minutes'), { target: { value: '2' } })
    expect(onChange).toHaveBeenCalledWith({ seconds: 120 })
  })

  it('a time held in a variable is shown by name and not turned into a number', () => {
    const { onChange } = mount({ seconds: { $var: 'how_long' }, unit: 'minutes' })
    expect(screen.getByTestId('off-variable').textContent).toContain('how_long')
    expect(screen.queryByTestId('off-for-minutes')).toBeNull()
    expect(onChange).not.toHaveBeenCalled()
  })

  it('covers, locks and toggles have no such row', () => {
    expect(canTurnOff('switch.on')).toBe(true)
    const others = ['switch.off', 'switch.toggle', 'cover.open', 'lock.unlock', 'button.press']
    expect(others.filter(canTurnOff)).toEqual([])
  })
})
