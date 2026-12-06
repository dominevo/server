// @vitest-environment jsdom
/**
 * `useAdminTabState` + `AdminTabStrip` (a strip drawn apart from its body) and `AdminTabs`:
 * the active tab is `?<param>=`, a change replaces history and drops the params the left tab
 * owned.
 */
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, useLocation, useNavigationType } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { AdminTabStrip, AdminTabs, useAdminTabState, type AdminTab } from '../AdminTabs'

const TABS: readonly AdminTab[] = [
  { id: 'a', label: 'Alpha', content: <p>alpha-body</p>, ownedParams: ['seed'] },
  { id: 'b', label: 'Beta', content: <p>beta-body</p> },
]

function Where() {
  const loc = useLocation()
  const type = useNavigationType()
  return (
    <output data-testid="where" data-nav={type}>
      {loc.search}
    </output>
  )
}

function Split({ paramName }: { readonly paramName?: string }) {
  const state = useAdminTabState(TABS, undefined, paramName)
  return (
    <>
      <AdminTabStrip tabs={TABS} state={state} />
      <section>{state.active?.content}</section>
    </>
  )
}

function renderSplit(search: string, paramName?: string) {
  return render(
    <MemoryRouter initialEntries={[`/p${search}`]}>
      <Split paramName={paramName} />
      <Where />
    </MemoryRouter>,
  )
}

describe('useAdminTabState + AdminTabStrip', () => {
  it('defaults to the first tab', () => {
    renderSplit('')
    expect(screen.getByText('alpha-body')).toBeTruthy()
  })

  it('a tab change drops the left tab’s ownedParams, keeps others, and replaces history', () => {
    renderSplit('?tab=a&seed=1&keep=2')
    const beta = screen.getByRole('tab', { name: 'Beta' })
    fireEvent.mouseDown(beta)
    fireEvent.click(beta)
    const where = screen.getByTestId('where')
    expect(where.textContent).toBe('?tab=b&keep=2')
    expect(where.getAttribute('data-nav')).toBe('REPLACE')
    expect(screen.getByText('beta-body')).toBeTruthy()
  })

  it('reads another parameter name', () => {
    renderSplit('?section=b', 'section')
    expect(screen.getByText('beta-body')).toBeTruthy()
  })
})

describe('AdminTabs', () => {
  it('renders the strip and the active body together', () => {
    render(
      <MemoryRouter initialEntries={['/p?tab=b']}>
        <AdminTabs tabs={TABS} />
      </MemoryRouter>,
    )
    expect(screen.getByRole('tab', { name: 'Alpha' })).toBeTruthy()
    expect(screen.getByText('beta-body')).toBeTruthy()
  })
})
