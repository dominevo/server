// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { KebabMenu } from '../kebab-menu'

const window = vi.hoisted(() => ({ shape: 'popover' }))
vi.mock('../../hooks/use-selector-presentation', () => ({
  useSelectorPresentation: () => window.shape,
}))

afterEach(() => {
  cleanup()
  window.shape = 'popover'
})

const items = [{ id: 'rename', label: 'Rename', onClick: () => undefined }]
const dots = (): string =>
  screen.getByTitle('More actions').querySelector('svg')?.getAttribute('class') ?? ''

it('has vertical dots, and horizontal ones where asked', () => {
  render(<KebabMenu items={items} />)
  expect(dots()).toContain('vertical')
  cleanup()
  render(<KebabMenu items={items} dots="horizontal" />)
  expect(dots()).not.toContain('vertical')
  expect(dots()).toMatch(/ellipsis|horizontal/)
})

it('titles its sheet with the thing it acts on, where given', () => {
  window.shape = 'sheet'
  render(<KebabMenu items={items} title="Actions of Tablet" sheetTitle="Tablet" />)
  fireEvent.click(screen.getByTitle('Actions of Tablet'))
  expect(screen.getByText('Tablet')).toBeTruthy()
  cleanup()
  render(<KebabMenu items={items} title="Actions of Tablet" />)
  fireEvent.click(screen.getByTitle('Actions of Tablet'))
  expect(screen.getByText('Actions of Tablet')).toBeTruthy()
})
