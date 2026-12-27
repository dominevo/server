/** The chart, the scene and the media player over a page of tiles, and a widget that throws. */

import { CommandOutcomeUnknownError, HubNotConnectedError } from '@dominevo/sdk'
import type { DeviceTile } from '@dominevo/types'
import type { DashboardWidget } from '@dominevo/types/client'
import { ConfirmDialogProvider } from '@dominevo/ui-library'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { reportSdkConnectionState } from '../../../lib/connection-health'
import { widget } from '../../__fixtures__/documents'
import { button, lampOn, offline, reading, rowAction, scene, tile } from '../../__fixtures__/tiles'
import { type PageTiles, PageTilesContext } from '../../data/page-tiles'
import { SectionHeader } from '../SectionHeader'
import type { DaySeries } from '../use-day-series'
import { WidgetCell } from '../WidgetCell'

const hub = vi.hoisted(() => ({ run: vi.fn(), series: vi.fn() }))
vi.mock('@dominevo/ui-library', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dominevo/ui-library')>()),
  useTrpcClient: () => ({ deviceTiles: { run: { mutate: hub.run } } }),
}))
vi.mock('../use-day-series', () => ({ useDaySeries: (): DaySeries => hub.series() }))

const page = { reload: vi.fn(), replace: vi.fn(), settle: vi.fn() }

function Address() {
  return <output data-testid="address">{useLocation().pathname}</output>
}

interface PageProps {
  readonly tile: DeviceTile
  readonly connected?: boolean
  readonly children: ReactNode
}

function Page({ tile: shown, connected = true, children }: PageProps) {
  const tiles: PageTiles = {
    tileOf: () => ({ status: 'ok', tile: shown }),
    stale: !connected,
    connected,
    ...page,
  }
  return (
    <ConfirmDialogProvider>
      <MemoryRouter>
        <Address />
        <Routes>
          <Route
            path="*"
            element={
              <PageTilesContext.Provider value={tiles}>{children}</PageTilesContext.Provider>
            }
          />
        </Routes>
      </MemoryRouter>
    </ConfirmDialogProvider>
  )
}

const SIZE = { w: 2, h: 1 }

const draw = (one: DashboardWidget, shown: DeviceTile, connected = true) =>
  render(
    <Page tile={shown} connected={connected}>
      <WidgetCell widget={one} size={SIZE} />
    </Page>,
  )

const plug = widget('plug0001', 'device-tile', [101])

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, 400, 94),
  )
  hub.run.mockReset().mockResolvedValue({ status: 'ok', pending: false })
  hub.series.mockReset()
  for (const mock of Object.values(page)) mock.mockReset()
})
afterEach(() => {
  cleanup()
  reportSdkConnectionState('connected')
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('the widgets', () => {
  it('chart: the day as a line with the value of now, and "no history" only when it is so', () => {
    const chart = widget('chart001', 'sensor-chart', [101])
    const sensor = reading(101, 'temperature', 'Kitchen', '21.4 °C')
    hub.series.mockReturnValue({ status: 'pending' })
    const { unmount } = draw(chart, sensor)
    expect(screen.queryByText(/No history/)).toBeNull()
    unmount()
    hub.series.mockReturnValue({
      status: 'ok',
      unit: '°C',
      points: [
        { x: 0, v: 20 },
        { x: 1, v: 21.4 },
      ],
      info: { key: 'cap:temperature-sensor.temperature', displayName: 'Temperature' },
      range: { low: 20, high: 21.4 },
      last: 21.4,
    })
    draw(chart, sensor)
    expect(screen.getByRole('img', { name: /Kitchen/ })).toBeTruthy()
    expect(screen.getByText('21.4 °C')).toBeTruthy()
  })

  it('scene: says what it is instead of a state, and runs', async () => {
    draw(widget('scene001', 'scene-button', [101]), scene(101))
    expect(screen.getByText('Scene')).toBeTruthy()
    expect(screen.queryByText('Ready')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Run' }))
    await waitFor(() => expect(hub.run.mock.calls[0]?.[0]).toMatchObject({ action: 'run' }))
  })

  it('media player: draws the controls the hub sends', () => {
    const player = tile(101, {
      kind: 'media',
      name: 'Speaker',
      rowActions: [{ id: 'play', parts: [button('turnOn', 'Play')] }],
    })
    draw(widget('player01', 'media-player', [101]), player)
    expect(screen.getByText('Speaker')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Play' })).toBeTruthy()
  })
})

describe('a command', () => {
  it('blocks the buttons while it runs, then shows the answer and reads a moving device again', async () => {
    let answer: (result: unknown) => void = () => undefined
    hub.run.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve
      }),
    )
    draw(plug, lampOn(101))
    const off = screen.getByRole<HTMLButtonElement>('button', { name: 'Turn off' })
    fireEvent.click(off)
    expect(off.disabled).toBe(true)
    const moving = lampOn(101, 'Moving')
    await act(async () => answer({ status: 'ok', pending: true, tile: moving }))
    expect(page.replace).toHaveBeenCalledWith(101, moving)
    expect(page.settle).toHaveBeenCalledTimes(1)
    expect(off.disabled).toBe(false)
  })

  it('that needs a value opens the page of the device', () => {
    const asks = tile(101, {
      rowActions: [
        {
          id: 'code',
          parts: [{ type: 'action', ...rowAction('turnOn', 'Code'), needsInput: true }],
        },
      ],
    })
    draw(plug, asks)
    fireEvent.click(screen.getByRole('button', { name: 'Code' }))
    expect(screen.getByTestId('address').textContent).toBe('/devices/101')
    expect(hub.run).not.toHaveBeenCalled()
  })

  it('cannot be pressed while the hub is away', () => {
    draw(plug, lampOn(101), false)
    const names = ['Turn off', 'Less', 'More']
    const buttons = names.map((name) => screen.getByRole<HTMLButtonElement>('button', { name }))
    expect(buttons.map((one) => one.disabled)).toEqual([true, true, true])
  })

  it('pressed as the hub goes says that it was not sent', async () => {
    vi.stubGlobal('fetch', () => Promise.reject(new Error('down')))
    draw(plug, lampOn(101))
    reportSdkConnectionState('disconnected')
    fireEvent.click(screen.getByRole('button', { name: 'Turn off' }))
    expect(await screen.findByText('Not sent: the hub is not connected')).toBeTruthy()
    expect(hub.run).not.toHaveBeenCalled()
  })

  it('that the SDK could not send says that it was not sent, and reads nothing again', async () => {
    hub.run.mockRejectedValue(new HubNotConnectedError())
    draw(plug, lampOn(101))
    fireEvent.click(screen.getByRole('button', { name: 'Turn off' }))
    expect(await screen.findByText('Not sent: the hub is not connected')).toBeTruthy()
    expect(page.settle).not.toHaveBeenCalled()
  })

  it('sent and never answered says that it may have run, and reads the tile again', async () => {
    hub.run.mockRejectedValue(new CommandOutcomeUnknownError())
    draw(plug, lampOn(101))
    fireEvent.click(screen.getByRole('button', { name: 'Turn off' }))
    expect(await screen.findByText('No answer: it may have run')).toBeTruthy()
    expect(page.settle).toHaveBeenCalledOnce()
    expect(page.replace).not.toHaveBeenCalled()
  })

  it('leaves no problem timer behind', async () => {
    hub.run.mockResolvedValue({ status: 'refused', reason: 'no-access' })
    const { unmount } = draw(plug, lampOn(101))
    fireEvent.click(screen.getByRole('button', { name: 'Turn off' }))
    await screen.findByText('You cannot do this')
    const cleared = vi.spyOn(globalThis, 'clearTimeout')
    unmount()
    expect(cleared).toHaveBeenCalled()
  })
})

describe('a tile that comes back', () => {
  it('has its buttons again', () => {
    const { rerender } = draw(plug, offline(101))
    expect(screen.queryByRole('button')).toBeNull()
    rerender(
      <Page tile={lampOn(101)}>
        <WidgetCell widget={plug} size={SIZE} />
      </Page>,
    )
    expect(screen.getByRole('button', { name: 'Turn off' })).toBeTruthy()
  })
})

describe('what cannot be drawn', () => {
  const broken = (): DeviceTile => {
    const bad = tile(101, { name: 'Broken' })
    Object.defineProperty(bad, 'stateText', {
      get: () => {
        throw new Error('bad tile')
      },
    })
    return bad
  }

  it('is drawn again by hand, or by the next answer of the hub', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    let bad = true
    const once = tile(101, { name: 'Broken' })
    Object.defineProperty(once, 'stateText', {
      get: () => {
        if (bad) throw new Error('bad tile')
        return { key: 'x', params: {}, text: 'Fine now' }
      },
    })
    const { rerender } = draw(plug, once)
    bad = false
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(screen.getByText('Fine now')).toBeTruthy()
    rerender(
      <Page tile={broken()}>
        <WidgetCell widget={plug} size={SIZE} />
      </Page>,
    )
    expect(screen.getByText(/Something went wrong here/)).toBeTruthy()
    rerender(
      <Page tile={lampOn(101)}>
        <WidgetCell widget={plug} size={SIZE} />
      </Page>,
    )
    expect(screen.getByText('Lamp')).toBeTruthy()
  })

  it('in a section header leaves its title', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const bad = reading(101, 'temperature', 'Kitchen', '21 °C')
    Object.defineProperty(bad, 'role', {
      get: () => {
        throw new Error('bad tile')
      },
    })
    render(
      <Page tile={bad}>
        <SectionHeader
          narrow={false}
          section={{ id: 'kitchen1', title: 'Kitchen', widgets: [plug] }}
        />
      </Page>,
    )
    expect(screen.getByRole('heading', { name: 'Kitchen' })).toBeTruthy()
  })
})
