import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { SearchResultsList } from './SearchResultsList'

const base = {
  groups: [],
  activeKey: null,
  query: 'porch',
  totalMatched: 0,
  truncated: false,
  onSelect: () => undefined,
  onHover: () => undefined,
}

describe('SearchResultsList — unanswered sources', () => {
  it('says it is still searching, not "no results", while a source is pending', () => {
    render(<SearchResultsList {...base} pending />)
    expect(screen.getByTestId('search-pending')).toBeTruthy()
  })

  it('says no results once everything answered', () => {
    render(<SearchResultsList {...base} pending={false} />)
    expect(screen.queryByTestId('search-pending')).toBeNull()
  })
})

describe('SearchResultsList — the integration line', () => {
  const row = (detail: string | undefined) => ({
    ...base,
    totalMatched: 1,
    groups: [
      {
        domain: 'device' as const,
        items: [
          {
            key: 'device:1',
            domain: 'device' as const,
            label: 'Porch',
            subtitle: '#1 · camera',
            detail,
            path: '/devices/1',
          },
        ],
      },
    ],
  })
  const lines = () =>
    Array.from(screen.getByRole('option').querySelectorAll('span.block')).map((l) => l.textContent)

  it('sits between the label and the subtitle', () => {
    render(<SearchResultsList {...row('Casa')} />)
    expect(lines()).toEqual(['Porch', 'Casa', '#1 · camera'])
  })

  it('renders no line when the integration is unknown', () => {
    render(<SearchResultsList {...row(undefined)} />)
    expect(lines()).toEqual(['Porch', '#1 · camera'])
  })
})
