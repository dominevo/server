import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

interface DocPart {
  readonly status: 'ok' | 'missing' | 'error'
  readonly markdown?: string
}

interface DocsAnswer {
  readonly readme: DocPart
  readonly changelog: DocPart
}

interface DocsQuery {
  data: DocsAnswer | undefined
  isPending: boolean
  isError: boolean
}

let query: DocsQuery = { data: undefined, isPending: true, isError: false }
const requested: { name: string; version: string }[] = []

vi.mock('@dominevo/ui-library', async () => {
  const actual =
    await vi.importActual<typeof import('@dominevo/ui-library')>('@dominevo/ui-library')
  return {
    ...actual,
    useAddonsGetPackageDocs: (input: { name: string; version: string }) => {
      requested.push(input)
      return query
    },
  }
})

import { AddonChangelogTab, AddonReadmeTab } from '../AddonDocsTabs'

const CHANGELOG = ['## 1.2.0', '- brand new thing', '## 1.1.0', '- older thing'].join('\n')

beforeEach(() => {
  requested.length = 0
  query = { data: undefined, isPending: true, isError: false }
})

describe('AddonReadmeTab', () => {
  it('reads the README of the INSTALLED version', () => {
    query = {
      data: {
        readme: { status: 'ok', markdown: 'Hello readme' },
        changelog: { status: 'missing' },
      },
      isPending: false,
      isError: false,
    }
    render(<AddonReadmeTab packageName="@dominevo/addon-a" version="1.1.0" update="1.2.0" />)
    expect(requested[0]).toEqual({ name: '@dominevo/addon-a', version: '1.1.0' })
    expect(screen.getByText('Hello readme')).toBeTruthy()
  })

  it('a pending query shows a spinner, not "no README"', () => {
    render(<AddonReadmeTab packageName="@dominevo/addon-a" version="1.1.0" update={undefined} />)
    expect(screen.getByText('Loading…')).toBeTruthy()
    expect(screen.queryByText('This package has no README.')).toBeNull()
  })

  it('an answered "missing" says the package has no README', () => {
    query = {
      data: { readme: { status: 'missing' }, changelog: { status: 'missing' } },
      isPending: false,
      isError: false,
    }
    render(<AddonReadmeTab packageName="@dominevo/addon-a" version="1.1.0" update={undefined} />)
    expect(screen.getByText('This package has no README.')).toBeTruthy()
  })
})

describe('AddonChangelogTab', () => {
  it('marks only the entries newer than the installed version, reading the latest', () => {
    query = {
      data: { readme: { status: 'missing' }, changelog: { status: 'ok', markdown: CHANGELOG } },
      isPending: false,
      isError: false,
    }
    render(<AddonChangelogTab packageName="@dominevo/addon-a" version="1.1.0" update="1.2.0" />)
    expect(requested[0]).toEqual({ name: '@dominevo/addon-a', version: '1.2.0' })
    expect(screen.getAllByText('New')).toHaveLength(1)
    expect(screen.getByTestId('changelog-entry-1.2.0').textContent).toContain('New')
    expect(screen.getByTestId('changelog-entry-1.1.0').textContent).not.toContain('New')
  })

  it('marks nothing when no update exists', () => {
    query = {
      data: { readme: { status: 'missing' }, changelog: { status: 'ok', markdown: CHANGELOG } },
      isPending: false,
      isError: false,
    }
    render(<AddonChangelogTab packageName="@dominevo/addon-a" version="1.2.0" update={undefined} />)
    expect(screen.queryByText('New')).toBeNull()
  })

  it('pending is not absent: no "no CHANGELOG" while the query has not answered', () => {
    render(<AddonChangelogTab packageName="@dominevo/addon-a" version="1.1.0" update={undefined} />)
    expect(screen.queryByText('This package has no CHANGELOG.')).toBeNull()
    expect(screen.getByText('Loading…')).toBeTruthy()
  })
})

describe('dev or uploaded copy', () => {
  it('says the registry text may differ, then shows the registry result', () => {
    query = {
      data: { readme: { status: 'ok', markdown: 'Hello' }, changelog: { status: 'missing' } },
      isPending: false,
      isError: false,
    }
    render(
      <AddonReadmeTab
        packageName="@x/y"
        version="1.0.0"
        update={undefined}
        installSource="local"
      />,
    )
    expect(screen.getByTestId('addon-dev-copy-hint')).toBeInTheDocument()
    expect(screen.getByText('Hello')).toBeInTheDocument()
  })

  it('a registry install shows no hint', () => {
    query = { data: undefined, isPending: true, isError: false }
    render(
      <AddonChangelogTab
        packageName="@x/y"
        version="1.0.0"
        update={undefined}
        installSource="npm"
      />,
    )
    expect(screen.queryByTestId('addon-dev-copy-hint')).toBeNull()
  })
})
