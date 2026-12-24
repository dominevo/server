// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { KebabMenu } from '../kebab-menu'

afterEach(cleanup)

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
