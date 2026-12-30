import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import en from '../../../i18n/en.json'
import { HOME, HOME_PAGE } from '../../dashboards/__fixtures__/documents'
import { DASHBOARDS_NATIVE_HOST_API } from '../../server/dashboards-app'
import App, { hostApi } from '../index'
import { change, host, resetHost } from './host-stubs/viewer-kit'
import { type Held, serveDashboards } from './hub'

const TEXT = en

beforeEach(resetHost)
afterEach(cleanup)

/** As the viewer mounts it: a query client per signed-in person. */
function open() {
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={queries}>
      <App />
    </QueryClientProvider>,
  )
}

const HELD: readonly Held[] = [
  { id: 'home', title: 'Home' },
  { id: 'night', title: 'Night' },
]

const tab = (name: string): HTMLElement => screen.getByRole('tab', { name })

/** A page with nothing on it: ids are one of a kind in a dashboard, so it copies no section. */
const emptyPage = (id: string, title: string) => ({
  id,
  title,
  sections: [],
  layouts: { phone: { sections: [] } },
})
const GARDEN = emptyPage('pagegarden', 'Garden')
const TWO_PAGES: readonly Held[] = [
  { id: 'home', title: 'Our home', content: { ...HOME, pages: [HOME_PAGE, GARDEN] } },
]

async function openFromSheet(name: string): Promise<void> {
  const current = await screen.findByRole('tab', { selected: true })
  fireEvent.click(current)
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name }))
}

describe('the host the app is built for', () => {
  it('is the one the hub declares it asks for', () => {
    expect(hostApi).toBe(DASHBOARDS_NATIVE_HOST_API)
  })
})

describe('the dashboards app', () => {
  it('names a dashboard of one page by its own name, and shows its tiles by name', async () => {
    serveDashboards(() => HELD)
    open()
    await screen.findByText('Hall lamp')
    expect(screen.getAllByRole('tab').map((one) => one.textContent)).toEqual(['Home'])
    expect(tab('Home').getAttribute('aria-selected')).toBe('true')
    expect(screen.getByText('Oven')).toBeTruthy()
    expect(screen.getByText('Kitchen camera')).toBeTruthy()
    expect(screen.getByText(TEXT['dashboardsApp.notDrawn'])).toBeTruthy()
  })

  it('opens the sheet of the dashboards from the current name, and another from it', async () => {
    serveDashboards(() => HELD)
    open()
    await screen.findByText('Hall lamp')
    expect(screen.queryByRole('dialog')).toBeNull()
    fireEvent.click(tab('Home'))
    const sheet = screen.getByRole('dialog', { name: TEXT['dashboardsApp.yourDashboards'] })
    expect(within(sheet).getByRole('button', { name: 'Home' })).toBeTruthy()
    fireEvent.click(within(sheet).getByRole('button', { name: 'Night' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    await waitFor(() => expect(tab('Night').getAttribute('aria-selected')).toBe('true'))
    expect(screen.queryByRole('tab', { name: 'Home' })).toBeNull()
  })

  it('remembers the dashboard of the person', async () => {
    serveDashboards(() => HELD)
    const first = open()
    await openFromSheet('Night')
    first.unmount()
    open()
    await waitFor(() => expect(tab('Night').getAttribute('aria-selected')).toBe('true'))
  })

  it('holds the pages of the open dashboard on top, and remembers the page', async () => {
    serveDashboards(() => TWO_PAGES)
    const first = open()
    await screen.findByText('Hall lamp')
    expect(screen.getAllByRole('tab').map((one) => one.textContent)).toEqual(['Home', 'Garden'])
    fireEvent.click(tab('Garden'))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByText(TEXT['dashboardsApp.emptyPage'])).toBeTruthy()
    first.unmount()
    open()
    await waitFor(() => expect(tab('Garden').getAttribute('aria-selected')).toBe('true'))
  })

  it('falls back to the first page when the open one is removed', async () => {
    let held = TWO_PAGES
    serveDashboards(() => held)
    open()
    await screen.findByText('Hall lamp')
    fireEvent.click(tab('Garden'))
    held = HELD
    act(() => change({ frameActive: false }))
    act(() => change({ frameActive: true }))
    await screen.findByText('Hall lamp')
    expect(screen.queryByRole('tab', { name: 'Garden' })).toBeNull()
  })

  it('opens the first one when the remembered one was deleted meanwhile', async () => {
    let held = HELD
    serveDashboards(() => held)
    const first = open()
    await openFromSheet('Night')
    first.unmount()
    held = HELD.slice(0, 1)
    open()
    await screen.findByText('Hall lamp')
    expect(tab('Home').getAttribute('aria-selected')).toBe('true')
    expect(screen.queryByRole('tab', { name: 'Night' })).toBeNull()
  })

  it('reads the list again when the chosen one is gone before it was opened', async () => {
    let held = HELD
    serveDashboards(() => held)
    open()
    await screen.findByText('Hall lamp')
    held = HELD.slice(0, 1)
    await openFromSheet('Night')
    await waitFor(() => expect(screen.queryByRole('tab', { name: 'Night' })).toBeNull())
    expect(tab('Home').getAttribute('aria-selected')).toBe('true')
  })

  it('shows person B nothing of person A', async () => {
    serveDashboards(() => [{ id: 'a1', title: 'Of A' }])
    const first = open()
    await screen.findByRole('tab', { name: 'Of A' })
    await screen.findByText('Hall lamp')
    first.unmount()
    host.person = 'b'
    host.answers.clear()
    serveDashboards(() => [])
    open()
    await screen.findByText(TEXT['dashboardsApp.none.title'])
    expect(screen.queryByText('Of A')).toBeNull()
    expect(screen.queryByText('Hall lamp')).toBeNull()
  })

  it('says there are none only when the hub answered with none', async () => {
    host.status = 'connecting'
    serveDashboards(() => [])
    open()
    expect(screen.getAllByTestId('skeleton').length).toBeGreaterThan(0)
    expect(screen.queryByText(TEXT['dashboardsApp.none.title'])).toBeNull()
    act(() => change({ status: 'connected' }))
    await screen.findByText(TEXT['dashboardsApp.none.title'])
  })

  it('says the hub is away, and reads again when it is back', async () => {
    host.status = 'offline'
    serveDashboards(() => HELD)
    open()
    await screen.findByText(TEXT['dashboardsApp.away.title'])
    expect(screen.queryByText(TEXT['dashboardsApp.none.title'])).toBeNull()
    act(() => change({ status: 'connected' }))
    await screen.findByText('Hall lamp')
  })

  it('keeps what was read while the hub is away, says so, and offers to try again', async () => {
    serveDashboards(() => HELD)
    open()
    await screen.findByText('Hall lamp')
    act(() => change({ status: 'offline' }))
    expect(screen.getByText(TEXT['dashboardsApp.stale'])).toBeTruthy()
    expect(screen.getByText('Hall lamp')).toBeTruthy()
    const before = host.calls.filter((call) => call === 'dashboards.list').length
    act(() => change({ status: 'connected' }))
    await waitFor(() =>
      expect(host.calls.filter((call) => call === 'dashboards.list').length).toBeGreaterThan(
        before,
      ),
    )
  })

  it('reads again when it is back on screen', async () => {
    serveDashboards(() => HELD)
    open()
    await screen.findByText('Hall lamp')
    const reads = () => host.calls.filter((call) => call === 'dashboards.list').length
    act(() => change({ frameActive: false }))
    const before = reads()
    act(() => change({ frameActive: true }))
    await waitFor(() => expect(reads()).toBeGreaterThan(before))
  })

  it('says a hub without the dashboards is too old', async () => {
    open()
    await screen.findByText(TEXT['dashboardsApp.tooOld.title'])
  })

  it('says a hub that lacks the tiles could not give the names', async () => {
    serveDashboards(() => HELD)
    host.answers.delete('deviceTiles.getTiles')
    open()
    await screen.findByText(TEXT['dashboardsApp.namesFailed'])
  })

  it('says an answer that does not parse could not be read, and offers to try again', async () => {
    serveDashboards(() => HELD)
    host.answers.set('dashboards.list', () => [{ id: 1 }])
    open()
    await screen.findByText(TEXT['dashboardsApp.failed.title'])
    expect(screen.queryByText(TEXT['dashboardsApp.none.title'])).toBeNull()
    expect(host.warnings.join()).toContain('dashboards.list')
    serveDashboards(() => HELD)
    fireEvent.click(screen.getByRole('button', { name: TEXT['dashboardsApp.retry'] }))
    await screen.findByText('Hall lamp')
  })

  it('says there is no access when the hub refuses', async () => {
    serveDashboards(() => HELD)
    host.answers.set('dashboards.list', () => {
      throw Object.assign(new Error('refused'), { data: { code: 'FORBIDDEN' } })
    })
    open()
    await screen.findByText(TEXT['dashboardsApp.noAccess.title'])
  })

  it('keeps long page names and several pages on one line that scrolls', async () => {
    const long = (i: number) => `A page with a rather long name number ${i}`
    const empties = Array.from({ length: 9 }, (_, i) => emptyPage(`pageempty${i + 1}`, long(i + 1)))
    const pages = [{ ...HOME_PAGE, title: long(0) }, ...empties]
    serveDashboards(() => [{ id: 'big', title: 'Big', content: { title: 'Big', pages } }])
    open()
    await screen.findByText('Hall lamp')
    expect(screen.getAllByRole('tab')).toHaveLength(10)
  })
})
