// @vitest-environment jsdom
import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { Activity } from 'lucide-react'
import { PageHeaderActions, PageShell } from '../page-shell'

describe('PageShell', () => {
  it('is a centred column capped at the page width, with a readable subtitle measure', () => {
    const { container } = render(
      <PageShell title="Cluster" subtitle="nodes">
        <p>body</p>
      </PageShell>,
    )
    const shell = container.firstElementChild
    expect(shell?.className).toContain('mx-auto')
    expect(shell?.className).toContain('max-w-page')
    expect(screen.getByText('nodes').className).toContain('max-w-prose')
  })

  it('lets a page narrow itself with its own max-width', () => {
    const { container } = render(
      <PageShell className="max-w-3xl">
        <p>body</p>
      </PageShell>,
    )
    expect(container.firstElementChild?.className).toContain('max-w-3xl')
    expect(container.firstElementChild?.className).not.toContain('max-w-page')
  })

  it('renders title, icon, actions and nav', () => {
    render(
      <PageShell
        icon={Activity}
        title="Cluster"
        subtitle="nodes"
        actions={<button type="button">Refresh</button>}
        nav={<nav aria-label="Sections">pills</nav>}
      >
        <p>body</p>
      </PageShell>,
    )
    expect(screen.getByRole('heading', { name: 'Cluster' })).toBeTruthy()
    expect(screen.getByText('nodes')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Refresh' })).toBeTruthy()
    expect(screen.getByRole('navigation', { name: 'Sections' })).toBeTruthy()
    expect(screen.getByText('body')).toBeTruthy()
  })

  it('skips the header when only children are set', () => {
    const { container } = render(
      <PageShell>
        <p>only-body</p>
      </PageShell>,
    )
    expect(container.querySelector('h1')).toBeNull()
    expect(screen.getByText('only-body')).toBeTruthy()
  })

  it('PageHeaderActions joins the header actions from inside the body', () => {
    render(
      <PageShell title="Cluster">
        <section data-testid="body">
          <PageHeaderActions>
            <button type="button">Add</button>
          </PageHeaderActions>
        </section>
      </PageShell>,
    )
    const add = screen.getByRole('button', { name: 'Add' })
    expect(screen.getByTestId('body').contains(add)).toBe(false)
    expect(
      screen.getByRole('heading', { name: 'Cluster' }).closest('div')?.parentElement?.contains(add),
    ).toBe(true)
  })

  it('PageHeaderActions renders inline when there is no PageShell header', () => {
    render(
      <section data-testid="body">
        <PageHeaderActions>
          <button type="button">Add</button>
        </PageHeaderActions>
      </section>,
    )
    expect(screen.getByTestId('body').contains(screen.getByRole('button', { name: 'Add' }))).toBe(
      true,
    )
  })
})
