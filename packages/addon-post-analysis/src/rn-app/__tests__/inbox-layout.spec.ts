import { describe, expect, it, vi } from 'vitest'

vi.mock('@dominevo/viewer-kit', () => ({}))

import { INBOX_LAYOUTS, parseInboxLayout } from '../inbox-layout.js'

describe('the remembered layout of the History list', () => {
  it.each(INBOX_LAYOUTS)('reads back the stored name %s', (name) => {
    expect(parseInboxLayout(name)).toBe(name)
  })
  it.each([
    [null],
    [''],
    ['a-layout-of-a-later-version'],
    ['true'],
  ])('reads %j as expanded', (stored) => {
    expect(parseInboxLayout(stored)).toBe('expanded')
  })
})
