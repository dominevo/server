// @vitest-environment jsdom
/** The tile of the administrators on the web: each view, what is not read, and a person it is not for. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render } from '../../__fixtures__/in-host'
import '../../../i18n'
import { widget } from '../../__fixtures__/documents'
import {
  clusterSummary,
  recordingSummary,
  systemFine,
  systemSummary,
} from '../../__fixtures__/system-answers'
import { type PageTiles, PageTilesContext } from '../../data/page-tiles'
import { WidgetTapsContext } from '../Tap'
import { WidgetCell } from '../WidgetCell'

const hub = vi.hoisted(() => ({ system: vi.fn(), cluster: vi.fn(), recordings: vi.fn() }))
vi.mock('@dominevo/ui-library', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dominevo/ui-library')>()),
  useTrpcClient: () => ({
    deviceTiles: {
      getSystemSummary: { query: hub.system },
      getClusterSummary: { query: hub.cluster },
      getRecordingSummary: { query: hub.recordings },
    },
  }),
  useLiveEvent: () => undefined,
}))
vi.mock('../../../contexts/auth-context', () => ({
  useAuth: () => ({ user: { id: 'ann', username: 'ann', isAdmin: true } }),
}))

const openDevice = vi.fn()
const nothing = (): void => undefined
const PAGE: PageTiles = {
  tileOf: () => ({ status: 'pending' }),
  stale: false,
  connected: true,
  reload: nothing,
  replace: nothing,
  settle: nothing,
}
const BIG = { w: 4, h: 2 }
/** The tile counts from the minute it last looked at: a little before that is whole hours for it. */
const before = (): number => Date.now() - 90_000

function draw(view: string | undefined, size: { w: number; h: number }) {
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={queries}>
      <MemoryRouter>
        <PageTilesContext.Provider value={PAGE}>
          <WidgetTapsContext.Provider
            value={{ pageTitle: () => undefined, openPage: nothing, openDevice }}
          >
            <WidgetCell
              widget={widget('systemone1', 'system', [], view === undefined ? {} : { view })}
              size={size}
            />
          </WidgetTapsContext.Provider>
        </PageTilesContext.Provider>
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return queries
}
const said = (words: string | RegExp): Promise<HTMLElement> => screen.findByText(words)

beforeEach(() => {
  openDevice.mockReset()
  for (const read of Object.values(hub)) read.mockReset()
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('the widget of the administrators', () => {
  it('never covers a count: in a narrow summary it sits under its icon, on one line', async () => {
    hub.system.mockResolvedValue(systemFine())
    draw('system', { w: 2, h: 2 })
    const storage = await screen.findByRole('group', { name: 'storage, 41%' })
    expect(storage.className).toContain('flex-col')
    expect(screen.getByText('41%').className).toContain('whitespace-nowrap')
    cleanup()

    draw('system', BIG)
    const named = await screen.findByRole('group', { name: 'storage, 41%' })
    expect(named.className).not.toContain('flex-col')
    expect(screen.getByText('storage')).toBeTruthy()
  })

  it('gives a name of two words a second line where a third of the tile is too narrow for it', async () => {
    // In the preview of the settings dialog on a phone "nodes off" was cut to "nodes …".
    hub.system.mockResolvedValue(systemFine())
    draw('system', BIG)
    await screen.findByRole('group', { name: 'storage, 41%' })
    const name = screen.getByText('nodes off')
    expect(name.className).toContain('line-clamp-2')
    expect(name.className.split(' ')).not.toContain('truncate')
  })

  it('counts the six parts of the system, a dash for the one nobody knows', async () => {
    hub.system.mockResolvedValue(systemSummary())
    draw(undefined, BIG)

    expect(await said('batteries')).toBeTruthy()
    for (const label of ['consum.', 'offline', 'node off', 'updates', 'storage']) {
      expect(screen.getByText(label)).toBeTruthy()
    }
    expect(screen.getByText('7')).toBeTruthy()
    expect(screen.getByLabelText('storage, –')).toBeTruthy()
    expect(screen.queryByText('0')).toBeNull()
  })

  it('small, says how many parts want a look, or that all is fine', async () => {
    hub.system.mockResolvedValue(systemSummary())
    draw('system', { w: 2, h: 1 })
    expect(await said('5 to see')).toBeTruthy()
    cleanup()

    hub.system.mockResolvedValue(systemFine())
    draw('system', { w: 1, h: 1 })
    expect(await said('All fine')).toBeTruthy()
  })

  it('draws the processor and the memory of each node, and says a node is off', async () => {
    hub.cluster.mockResolvedValue(clusterSummary(before()))
    draw('cluster', BIG)

    expect(await said('3 of 4')).toBeTruthy()
    expect(screen.getByLabelText('Hub, CPU 34%, RAM 61%')).toBeTruthy()
    expect(screen.getByLabelText('Garage, off for 5 h')).toBeTruthy()
    expect(screen.getAllByRole('progressbar')).toHaveLength(6)
  })

  it('says what each camera keeps and what is left on the disk; a camera opens its page', async () => {
    hub.recordings.mockResolvedValue(recordingSummary(before()))
    draw('recordings', BIG)

    expect(await said('7 of 8')).toBeTruthy()
    expect(await said('stopped for 2 h')).toBeTruthy()
    expect(screen.getByText('1.2 TB left')).toBeTruthy()
    // Six lines: the title, the disk and four cameras; the title says there are eight.
    expect(screen.getByText('Garage')).toBeTruthy()
    expect(screen.queryByText('Porch')).toBeNull()
    expect(screen.queryByText(/more/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Entrance, 14 days' }))
    expect(openDevice).toHaveBeenCalledWith(42)
  })

  it('draws how full each class of the storage is, and no bar for the one not measured', async () => {
    hub.recordings.mockResolvedValue(recordingSummary(before()))
    draw('storage', BIG)

    expect(await said('Footage')).toBeTruthy()
    expect(screen.getByLabelText('Small footage, 91%')).toBeTruthy()
    expect(screen.getByLabelText('Event pictures, –')).toBeTruthy()
    expect(screen.getAllByRole('progressbar')).toHaveLength(3)
  })

  it.each([
    'recordings',
    'storage',
  ])('in a narrow tile says what is left on the disk in figures, without a sliver of a bar (%s)', async (view) => {
    hub.recordings.mockResolvedValue(recordingSummary(before()))
    draw(view, { w: 2, h: 2 })

    expect(await said('1.2 TB left')).toBeTruthy()
    expect(screen.getAllByText('68%').length).toBeGreaterThan(0)
    expect(screen.queryAllByRole('progressbar')).toHaveLength(0)
  })

  it('says a read that failed was not read: a dash, never a zero and never "all fine"', async () => {
    hub.cluster.mockRejectedValue(new Error('no answer'))
    draw('cluster', BIG)

    expect(await said('Not read')).toBeTruthy()
    expect(screen.getByText('–')).toBeTruthy()
    expect(screen.queryByText('0')).toBeNull()
    expect(screen.queryByText('All fine')).toBeNull()
    expect(screen.queryByRole('progressbar')).toBeNull()
  })

  it.each([
    ['en-GB', /^Not read since \d\d:\d\d$/],
    ['en-US', /^Not read since \d\d:\d\d\s(AM|PM)$/],
  ])('says since when it was not read, in the clock of the person (%s)', async (locale, words) => {
    vi.spyOn(navigator, 'language', 'get').mockReturnValue(locale)
    hub.cluster.mockResolvedValueOnce(clusterSummary(before())).mockRejectedValue(new Error('away'))
    const queries = draw('cluster', BIG)
    expect(await said('3 of 4')).toBeTruthy()

    await queries.refetchQueries()

    expect(await said(words)).toBeTruthy()
    expect(screen.getByText('–')).toBeTruthy()
    expect(screen.queryByText('Hub')).toBeNull()
    expect(screen.queryByRole('progressbar')).toBeNull()
  })

  it('is quiet words for a person who is no administrator: no error and no data', async () => {
    hub.system.mockResolvedValue({ status: 'refused', reason: 'not-admin' })
    for (const size of [BIG, { w: 1, h: 1 }]) {
      draw('system', size)
      expect(await said(/^(Only for administrators|Admins only)$/)).toBeTruthy()
      expect(screen.queryByText('–')).toBeNull()
      expect(screen.queryByText('Not read')).toBeNull()
      expect(screen.queryByRole('button')).toBeNull()
      cleanup()
    }
  })

  it('is the same quiet words when the hub refuses the read itself, in every view: never "not read", nothing to press', async () => {
    const refused = Object.assign(new Error('refused'), { data: { code: 'FORBIDDEN' } })
    for (const read of Object.values(hub)) read.mockRejectedValue(refused)
    for (const view of ['system', 'cluster', 'recordings', 'storage']) {
      draw(view, BIG)
      expect(await said('Only for administrators')).toBeTruthy()
      expect(screen.queryByText('–')).toBeNull()
      expect(screen.queryByText(/Not read/)).toBeNull()
      expect(screen.queryByRole('button')).toBeNull()
      cleanup()
    }
  })

  it('reads again at a press on what was not read', async () => {
    hub.system.mockRejectedValueOnce(new Error('no answer')).mockResolvedValue(systemSummary())
    draw('system', { w: 2, h: 1 })
    fireEvent.click(await screen.findByRole('button', { name: 'System, Not read, Try again' }))
    expect(await said('5 to see')).toBeTruthy()
    expect(screen.queryByRole('button')).toBeNull()
  })
})
