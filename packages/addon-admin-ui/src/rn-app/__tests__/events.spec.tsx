/** The latest events of some cameras on a page of the phone. */
import type { DeviceTile } from '@dominevo/types'
import type { DashboardWidget } from '@dominevo/types/client'
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { widget } from '../../dashboards/__fixtures__/documents'
import { tile } from '../../dashboards/__fixtures__/tiles'
import { open, pause } from './command-screen'
import { change, host, resetHost } from './host-stubs/viewer-kit'
import { type Cells, servePage } from './page-hub'

beforeEach(() => resetHost())
afterEach(() => cleanup())

const CARD: Cells = { w: 4, h: 2 }
const camera = (id: number, name: string): DeviceTile =>
  tile(id, { kind: 'camera', role: 'camera', name })

const NOW = new Date()
const at = (hours: number, minutes: number): number =>
  new Date(NOW.getFullYear(), NOW.getMonth(), NOW.getDate(), hours, minutes).getTime()

const seen = (trackId: string, deviceId: number, className: string, lastSeen: number) => ({
  trackId,
  deviceId,
  className,
  lastSeen,
  active: false,
})

function serve(
  tracks: (() => unknown) | readonly unknown[],
  cameras: readonly DeviceTile[] = [camera(1, 'Terrace')],
  cells: Cells = CARD,
  over: Partial<DashboardWidget> = {},
) {
  const events = {
    ...widget('events001', 'camera-events', cameras.length ? cameras.map((c) => c.authority) : [1]),
    ...over,
  }
  const hub = servePage(cameras, [events], cells)
  host.answers.set(
    'pipelineAnalytics.listRecentTracks',
    typeof tracks === 'function' ? tracks : () => ({ tracks, nextCursor: null }),
  )
  return hub
}

const pictures = (): HTMLElement[] => screen.queryAllByTestId('image')
const text = (words: string | RegExp): Promise<HTMLElement> =>
  screen.findByText(words, undefined, { timeout: 3_000 })
const refused = (): never => {
  throw Object.assign(new Error('refused'), { data: { code: 'FORBIDDEN' } })
}
const broken = (): never => {
  throw new Error('broken')
}

describe('the latest events on a page of the phone', () => {
  it('shows each picture with its time and what was seen, and the one camera on top', async () => {
    serve([seen('t1', 1, 'person', at(0, 12)), seen('t2', 1, 'car', at(0, 1))])
    open()
    await text(/Person/)
    screen.getByText('Latest events')
    screen.getByText('Terrace')
    screen.getByText(/00:01 .*Car|Car.*00:01|12:01.*Car/)
    expect(pictures()[0]?.getAttribute('data-uri')).toBe(
      'https://hub.test/addon/pipeline-analytics/event-media/o/track/t1',
    )
    expect(pictures()[0]?.getAttribute('data-headers')).toBe('{"Authorization":"Bearer test"}')
  })

  it('names the camera under each picture where there are several', async () => {
    serve(
      [seen('t1', 1, 'person', at(0, 12)), seen('t2', 2, 'car', at(0, 1))],
      [camera(1, 'Terrace'), camera(2, 'Door')],
    )
    open()
    await text('Terrace')
    screen.getByText('Door')
  })

  it('asks only for the cameras, without what nobody saw', async () => {
    let asked: unknown
    serve([])
    host.answers.set('pipelineAnalytics.listRecentTracks', (input) => {
      asked = input
      return { tracks: [], nextCursor: null }
    })
    open()
    await text('Nothing seen recently')
    expect(asked).toEqual({
      deviceIds: [1],
      limit: 12,
      projection: 'slim',
      excludeSources: ['sensor', 'audio'],
    })
  })

  it('draws only as many pictures as fit, and more where the card is taller', async () => {
    const many = [1, 2, 3, 4, 5, 6, 7].map((i) => seen(`t${i}`, 1, 'person', at(0, i)))
    serve(many)
    open()
    await waitFor(() => expect(pictures()).toHaveLength(3))
    cleanup()
    resetHost()
    serve(many, [camera(1, 'Terrace')], { w: 4, h: 3 })
    open()
    await waitFor(() => expect(pictures()).toHaveLength(6))
  })

  it('says one line for the last one where there is no room for pictures', async () => {
    serve([seen('t1', 1, 'person', at(0, 12))], [camera(1, 'Terrace')], { w: 2, h: 1 })
    open()
    await text(/Person/)
    expect(pictures()).toHaveLength(0)
  })

  it('while it is read says so, never that nothing was seen', async () => {
    serve(() => new Promise(() => {}))
    open()
    await text('Reading')
    expect(screen.queryByText('Nothing seen recently')).toBeNull()
  })

  it('says it could not be read, and reads again at a press', async () => {
    let calls = 0
    serve(() => {
      calls += 1
      return broken()
    })
    open()
    const again = await screen.findByRole(
      'button',
      { name: /Could not be read/ },
      { timeout: 8_000 },
    )
    expect(screen.queryByText('Nothing seen recently')).toBeNull()
    const before = calls
    fireEvent.click(again)
    await waitFor(() => expect(calls).toBeGreaterThan(before))
  }, 12_000)

  it('says it is not available to who may not read events', async () => {
    serve(refused)
    open()
    await text('Not available')
    expect(screen.queryByText('Nothing seen recently')).toBeNull()
  })

  it('reads nothing where the camera is not there for this person', async () => {
    serve([], [])
    open()
    await text('Not available')
    expect(host.calls).not.toContain('pipelineAnalytics.listRecentTracks')
  })

  it('says quietly that a picture is missing', async () => {
    serve([seen('t1', 1, 'person', at(0, 12))])
    open()
    await waitFor(() => expect(pictures()).toHaveLength(1))
    const [first] = pictures()
    if (first) fireEvent.error(first)
    await screen.findByLabelText('No picture')
    expect(pictures()).toHaveLength(0)
  })

  it('opens the page of the camera from a picture', async () => {
    serve([seen('t1', 1, 'person', at(0, 12))])
    open()
    fireEvent.click(
      await screen.findByRole('button', { name: /Person, Terrace/ }, { timeout: 3_000 }),
    )
    expect(host.opened).toEqual([1])
  })

  it('marks what it shows as old once the hub is away', async () => {
    serve([seen('t1', 1, 'person', at(0, 12))])
    open()
    await text(/Person/)
    change({ status: 'offline' })
    await screen.findByLabelText(/Latest events.*Old value/)
  })

  it('reads again on coming back, keeping what it had if that fails', async () => {
    serve([seen('t1', 1, 'person', at(0, 12))])
    open()
    await text(/Person/)
    change({ frameActive: false })
    await pause()
    let again = 0
    host.answers.set('pipelineAnalytics.listRecentTracks', () => {
      again += 1
      return broken()
    })
    change({ frameActive: true })
    await waitFor(() => expect(again).toBeGreaterThan(0))
    screen.getByText(/Person/)
  })

  it('speaks Italian', async () => {
    host.language = 'it'
    serve([])
    open()
    await text('Nessun evento recente')
    screen.getByText('Ultimi eventi')
  })
})

describe('a contact left open', () => {
  const contact = (state: 'open' | 'closed'): DeviceTile =>
    tile(5, { kind: 'sensor-binary', role: 'contact', state, name: 'Window' })

  it('takes the warning colour, one cell or two', async () => {
    for (const cells of [
      { w: 1, h: 1 },
      { w: 2, h: 1 },
    ]) {
      resetHost()
      servePage([contact('open')], [widget('contact01', 'device-tile', [5])], cells)
      open()
      await screen.findByTestId('tile-wash', undefined, { timeout: 3_000 })
      cleanup()
    }
  })

  it('does not when it is closed', async () => {
    servePage([contact('closed')], [widget('contact01', 'device-tile', [5])], { w: 2, h: 1 })
    open()
    await text('Window')
    expect(screen.queryByTestId('tile-wash')).toBeNull()
  })
})
