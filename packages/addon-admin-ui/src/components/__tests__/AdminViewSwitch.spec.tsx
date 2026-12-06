// @vitest-environment jsdom
/**
 * AdminViewSwitch — the views of one tab as a segmented control on `?view=`: the active view
 * is read from the URL, a change REPLACES history and drops the params the left view owned.
 */
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, useLocation, useNavigationType } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { AdminViewSwitch, type AdminView } from '../AdminViewSwitch'

const VIEWS: readonly AdminView[] = [
  { id: 'one', label: 'One', content: <p>one-body</p>, ownedParams: ['seed'] },
  { id: 'two', label: 'Two', content: <p>two-body</p> },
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

function renderAt(search: string, views: readonly AdminView[] = VIEWS) {
  return render(
    <MemoryRouter initialEntries={[`/p${search}`]}>
      <AdminViewSwitch ariaLabel="Views" views={views} />
      <Where />
    </MemoryRouter>,
  )
}

describe('AdminViewSwitch', () => {
  it('opens the first view when the URL names none', () => {
    renderAt('')
    expect(screen.getByText('one-body')).toBeTruthy()
  })

  it('falls back to the first view for an unknown id', () => {
    renderAt('?view=bogus')
    expect(screen.getByText('one-body')).toBeTruthy()
  })

  it('opens the view the URL names', () => {
    renderAt('?view=two')
    expect(screen.getByText('two-body')).toBeTruthy()
  })

  it('a change drops the params the left view owned, keeps the rest, and replaces history', () => {
    renderAt('?view=one&seed=x&keep=1')
    fireEvent.click(screen.getByRole('radio', { name: 'Two' }))
    const where = screen.getByTestId('where')
    expect(where.textContent).toBe('?view=two&keep=1')
    expect(where.getAttribute('data-nav')).toBe('REPLACE')
    expect(screen.getByText('two-body')).toBeTruthy()
  })

  it('re-selecting the active view keeps its own params', () => {
    renderAt('?view=one&seed=x')
    fireEvent.click(screen.getByRole('radio', { name: 'One' }))
    expect(screen.getByTestId('where').textContent).toBe('?view=one&seed=x')
  })

  it('renders no control for a single view', () => {
    const [only] = VIEWS
    renderAt('', only === undefined ? [] : [only])
    expect(screen.queryByRole('radiogroup')).toBeNull()
    expect(screen.getByText('one-body')).toBeTruthy()
  })
})
