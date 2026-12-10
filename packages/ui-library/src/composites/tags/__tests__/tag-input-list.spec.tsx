// @vitest-environment jsdom
/**
 * The suggestion list of the tag input renders through `SelectorList`, while
 * the text box keeps the focus: typing, arrows, Enter and "add what I typed".
 */
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { TagInput } from '../tag-input'
import type { TagRegistry } from '../use-tag-registry'

const NO_COUNTS = {
  coreBlocks: 0,
  schedulers: 0,
  templates: 0,
  actions: 0,
  devices: 0,
  notificationRules: 0,
}
const registry: TagRegistry = {
  entries: [
    {
      name: 'Garden',
      color: 'tag-c',
      icon: 'leaf',
      styled: true,
      counts: NO_COUNTS,
    },
    {
      name: 'Garage',
      color: 'tag-b',
      icon: 'tag',
      styled: false,
      counts: NO_COUNTS,
    },
    {
      name: 'Night',
      color: 'tag-e',
      icon: 'moon',
      styled: true,
      counts: NO_COUNTS,
    },
  ],
  failed: false,
  presence: 'present',
  setStyle: vi.fn(async () => {}),
  rename: vi.fn(async () => {}),
  remove: vi.fn(async () => {}),
}
vi.mock('../use-tag-registry', () => ({ useTagRegistry: () => registry }))

function setup(): { onChange: ReturnType<typeof vi.fn>; box: HTMLElement } {
  const onChange = vi.fn()
  render(<TagInput value={[]} onChange={onChange} label="Tags" />)
  const box = screen.getByRole('combobox', { name: 'Tags' })
  fireEvent.focus(box)
  return { onChange, box }
}

describe('TagInput suggestion list', () => {
  it('lists the matching tags as options and keeps the focus in the text box', () => {
    const { box } = setup()
    fireEvent.change(box, { target: { value: 'ga' } })
    const options = screen.getAllByRole('option')
    expect(options.map((o) => o.textContent)).toEqual(
      expect.arrayContaining([expect.stringContaining('Garden')]),
    )
    expect(options.length).toBeGreaterThanOrEqual(2)
    expect(box.getAttribute('aria-activedescendant')).toBe(options[0]?.id)
  })

  it('ArrowDown moves the active option and Enter adds it', () => {
    const { box, onChange } = setup()
    fireEvent.change(box, { target: { value: 'ga' } })
    const options = screen.getAllByRole('option')
    fireEvent.keyDown(box, { key: 'ArrowDown' })
    expect(box.getAttribute('aria-activedescendant')).toBe(options[1]?.id)
    fireEvent.keyDown(box, { key: 'Enter' })
    expect(onChange).toHaveBeenCalledTimes(1)
  })

  it('a name no tag has is offered as an Add row and added on click', () => {
    const { box, onChange } = setup()
    fireEvent.change(box, { target: { value: 'Brand new' } })
    const row = screen.getAllByRole('option')[0]
    expect(row?.textContent).toContain('Add')
    if (row !== undefined) fireEvent.click(row)
    expect(onChange).toHaveBeenCalledWith(['Brand new'])
  })

  it('Escape closes the list', () => {
    const { box } = setup()
    fireEvent.change(box, { target: { value: 'ga' } })
    fireEvent.keyDown(box, { key: 'Escape' })
    expect(screen.queryByRole('option')).toBeNull()
  })
})
