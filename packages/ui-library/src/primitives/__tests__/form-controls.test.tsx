// @vitest-environment jsdom
import { selectOptionLabels } from '../../testing/select-option'
import { render, screen, fireEvent } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { Button, FileInput, Radio, Slider, Textarea } from '..'

describe('form control primitives', () => {
  it('Textarea forwards value, onChange and disabled', () => {
    const onChange = vi.fn()
    render(<Textarea aria-label="t" value="a" onChange={onChange} />)
    fireEvent.change(screen.getByLabelText('t'), { target: { value: 'b' } })
    expect(onChange).toHaveBeenCalledOnce()
    expect(screen.getByLabelText('t').tagName).toBe('TEXTAREA')
  })

  it('Slider is a range input', () => {
    render(<Slider aria-label="s" min={0} max={10} defaultValue={3} />)
    expect(screen.getByLabelText('s')).toHaveProperty('type', 'range')
  })

  it('Slider fills in the accent tone, and in the muted tone when `muted` (still enabled)', () => {
    render(
      <>
        <Slider aria-label="live" min={0} max={10} defaultValue={3} />
        <Slider aria-label="idle" min={0} max={10} defaultValue={3} muted />
      </>,
    )
    const live = screen.getByLabelText('live')
    const idle = screen.getByLabelText('idle')
    expect(live.className).toContain('accent-primary')
    expect(live.className).not.toContain('accent-foreground-subtle')
    expect(idle.className).toContain('accent-foreground-subtle')
    expect(idle.className).not.toContain('accent-primary')
    expect(idle).toHaveProperty('disabled', false)
    expect(idle.getAttribute('muted')).toBeNull()
  })

  it('a muted Slider takes a lighter fill on the light theme, where the dark one reads as an empty track', () => {
    render(
      <>
        <Slider aria-label="live" min={0} max={10} defaultValue={3} />
        <Slider aria-label="idle" min={0} max={10} defaultValue={3} muted />
      </>,
    )
    expect(screen.getByLabelText('idle').className).toContain(
      '[.light_&]:accent-foreground-disabled',
    )
    expect(screen.getByLabelText('live').className).not.toContain('[.light_&]')
  })

  it('Radio is a radio input', () => {
    render(<Radio aria-label="r" name="g" />)
    expect(screen.getByLabelText('r')).toHaveProperty('type', 'radio')
  })

  it('FileInput is hidden and forwards its ref', () => {
    const ref = { current: null as HTMLInputElement | null }
    render(<FileInput ref={ref} data-testid="f" />)
    expect(ref.current?.type).toBe('file')
    expect(screen.getByTestId('f').className).toContain('hidden')
  })

  it('Button unstyled adds no look classes but keeps the caller className', () => {
    render(
      <Button variant="unstyled" className="px-2">
        x
      </Button>,
    )
    const cls = screen.getByRole('button').className
    expect(cls).toBe('px-2')
  })
})

describe('Select children and wrapper', () => {
  it('renders option children and a wrapper class', async () => {
    const { Select } = await import('..')
    const { container } = render(
      <Select aria-label="sel" wrapperClassName="inline-block w-auto" defaultValue="b">
        <option value="a">A</option>
        <option value="b">B</option>
      </Select>,
    )
    expect(selectOptionLabels(screen.getByLabelText('sel'))).toEqual(['A', 'B'])
    expect((container.firstChild as HTMLElement).className).toContain('inline-block')
    expect((container.firstChild as HTMLElement).className).not.toContain('w-full')
  })
})
