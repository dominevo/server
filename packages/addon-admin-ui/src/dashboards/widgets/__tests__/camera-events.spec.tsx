/** Who and what the cameras saw, for who may see them. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, screen, waitFor } from '@testing-library/react'
import { render } from '../../__fixtures__/in-host'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { widget } from '../../__fixtures__/documents'
import { camera } from '../../__fixtures__/tiles'
import { type PageTiles, PageTilesContext, type TileRead } from '../../data/page-tiles'
import { CameraEventsWidget } from '../CameraEventsWidget'

const hub = vi.hoisted(() => ({ tracks: vi.fn(), image: vi.fn() }))
vi.mock('@dominevo/ui-library', async (importOriginal) => {
  const client = { pipelineAnalytics: { listRecentTracks: { query: hub.tracks } } }
  return {
    ...(await importOriginal<typeof import('@dominevo/ui-library')>()),
    useTrpcClient: () => client,
  }
})
vi.mock('../../../contexts/auth-context', () => ({ useAuth: () => ({ user: { id: 'bob' } }) }))
vi.mock('../../../lib/authed-media', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../lib/authed-media')>()),
  useAuthedImage: (url: string) => hub.image(url),
}))

const NOW = new Date(2026, 9, 9, 19, 4).getTime()
const track = (trackId: string, over: object = {}) => ({
  trackId,
  deviceId: 101,
  className: 'person',
  lastSeen: NOW - 60_000,
  active: false,
  ...over,
})
const GONE: TileRead = { status: 'gone' }
const seen = (id: number): TileRead => ({
  status: 'ok',
  tile: { ...camera(id), name: `Cam ${id}` },
})

const reload = vi.fn()
function draw(tileOf: PageTiles['tileOf'], devices = [101, 102]) {
  const tiles: PageTiles = {
    tileOf,
    stale: false,
    connected: true,
    reload,
    replace: vi.fn(),
    settle: vi.fn(),
  }
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <PageTilesContext.Provider value={tiles}>
        <CameraEventsWidget widget={widget('events01', 'camera-events', devices)} />
      </PageTilesContext.Provider>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] })
  hub.tracks.mockReset().mockResolvedValue({ tracks: [track('t1')], nextCursor: null })
  hub.image.mockReset().mockReturnValue({ src: 'blob:one', failed: false })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

it('says who or what, where and when, the finest word first', async () => {
  const tracks = [
    track('t1', { subLabel: 'Anna' }),
    track('t2', { deviceId: 102, className: 'animal', label: 'dog' }),
    track('t3', { lastSeen: new Date(2026, 9, 3, 10).getTime() }),
  ]
  hub.tracks.mockResolvedValue({ tracks, nextCursor: null })
  draw(seen)
  await screen.findByText('Anna')
  expect(screen.getAllByRole('listitem').map((row) => row.textContent)).toEqual([
    expect.stringMatching(/^AnnaCam 10107:03\sPM$/),
    expect.stringMatching(/^DogCam 10207:03\sPM$/),
    'PersonCam 101Oct 3',
  ])
})

it('asks only for the cameras the person may see: one more and the hub refuses them all', async () => {
  draw((id) => (id === 101 ? seen(id) : GONE))
  await screen.findByText('Person')
  expect(hub.tracks.mock.lastCall?.[0]).toMatchObject({ deviceIds: [101] })
})

it('is not available to who may see none of them, and asks nothing', () => {
  draw(() => GONE)
  expect(screen.getByText('Not available')).toBeTruthy()
  expect(hub.tracks).not.toHaveBeenCalled()
})

it('waits until it knows which cameras the person may see', () => {
  draw((id) => (id === 101 ? seen(id) : { status: 'pending' }))
  expect(hub.tracks).not.toHaveBeenCalled()
  expect(screen.queryByText('Not available')).toBeNull()
})

it('is not available when the hub refuses the events', async () => {
  hub.tracks.mockRejectedValue(Object.assign(new Error('no'), { data: { code: 'FORBIDDEN' } }))
  draw(seen)
  expect(await screen.findByText('Not available')).toBeTruthy()
})

it('says that nothing was seen only when the hub answered so', async () => {
  hub.tracks.mockResolvedValue({ tracks: [], nextCursor: null })
  draw(seen)
  expect(screen.queryByText('Nothing seen yet')).toBeNull()
  expect(await screen.findByText('Nothing seen yet')).toBeTruthy()
})

it('takes the picture by the way that asks who is looking', async () => {
  draw(seen)
  await screen.findByText('Person')
  await waitFor(() => expect(hub.image).toHaveBeenCalled())
  expect(hub.image.mock.lastCall?.[0]).toMatch(/\/event-media\/o\/track\/t1$/)
})
