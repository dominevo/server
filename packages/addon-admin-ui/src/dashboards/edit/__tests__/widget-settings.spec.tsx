/** The settings of a chart: its reading belongs to its device. */
import type { DeviceTile } from '@dominevo/types'
import type { DashboardPage } from '@dominevo/types/client'
import { ConfirmDialogProvider, type DeviceScopeListProps } from '@dominevo/ui-library'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, screen, within } from '@testing-library/react'
import type { ReactElement, ReactNode } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { dimmerOn } from '../../__fixtures__/controls'
import { widget } from '../../__fixtures__/documents'
import { render } from '../../__fixtures__/in-host'
import { NO_CONTAINERS } from '../../__fixtures__/no-containers'
import { PageTilesContext } from '../../data/page-tiles'
import { type WidgetChange, WidgetSettings, type WidgetSettingsProps } from '../WidgetSettings'

vi.mock('../../../contexts/auth-context', () => ({ useAuth: () => ({ user: { id: 'alice' } }) }))

vi.mock('../../data/use-calendars', () => ({
  useCalendars: () => ({
    status: 'ok',
    data: [
      { id: 'home', name: 'Home' },
      { id: 'work', name: 'Work' },
    ],
  }),
}))
vi.mock('../../data/use-series', () => ({ useSeriesList: () => ({ data: [] }) }))
vi.mock('@dominevo/ui-library', async (importOriginal) => {
  const library = await importOriginal<typeof import('@dominevo/ui-library')>()
  return {
    ...library,
    useTrpcClient: () => ({
      deviceTiles: { listSections: { query: async () => NO_CONTAINERS } },
    }),
    // Without the rooms, which are read from the hub.
    DeviceScopeList: ({ devices, ...rest }: DeviceScopeListProps) => (
      <library.ScopeList
        noun="camera"
        items={devices.map(({ id, name }) => ({ id, name }))}
        {...rest}
      />
    ),
    useDeviceManagerListAll: () => ({
      status: 'success',
      data: [101, 102].map((id) => ({ id, name: `Cam ${id}`, type: 'camera' })),
    }),
    DeviceValuePicker: (props: { onChange: (picked: { deviceId: number }) => void }) => (
      <>
        {[101, 102].map((deviceId) => (
          <button key={deviceId} type="button" onClick={() => props.onChange({ deviceId })}>
            {`Pick ${deviceId}`}
          </button>
        ))}
      </>
    ),
  }
})

const EDITING = {
  callerId: 'alice',
  dashboardId: 'dash1',
  isAdmin: true,
  breakpoint: 'desktop',
} as const

const ENTER = { key: 'Enter' }

afterEach(cleanup)

/** The preview is the widget itself, which may go to another page. */
const Around = ({ children }: { readonly children: ReactNode }): ReactNode => (
  <QueryClientProvider client={new QueryClient()}>
    <MemoryRouter>{children}</MemoryRouter>
  </QueryClientProvider>
)
const draw = (dialog: ReactElement) => render(dialog, { wrapper: Around })

function settle(picked: string): WidgetChange | undefined {
  const onDone = vi.fn<(change: WidgetChange) => void>()
  draw(
    <WidgetSettings
      widget={widget('chart001', 'sensor-chart', [101], { series: 'humidity' })}
      name="Kitchen"
      ownName="Kitchen"
      pages={[]}
      size={{ w: 4, h: 1 }}
      columns={12}
      editing={EDITING}
      onDone={onDone}
      onClose={() => undefined}
    />,
  )
  fireEvent.click(screen.getByRole('button', { name: picked }))
  fireEvent.click(screen.getByRole('button', { name: 'Done' }))
  return onDone.mock.lastCall?.[0]
}

it('forgets the reading when the device changes', () => {
  const change = settle('Pick 102')
  expect(change?.devices).toEqual([102])
  expect(change?.config).toEqual({})
})

it('keeps the reading when the same device is picked again', () => {
  expect(settle('Pick 101')).toMatchObject({ devices: [101], config: { series: 'humidity' } })
})

describe('the look', () => {
  const PAGES: DashboardPage[] = [
    { id: 'pagebeds', title: 'Bedrooms', sections: [], layouts: {} },
    { id: 'pagehall', title: 'Hall', sections: [], layouts: {} },
  ]

  function openLook(widgetId: string, over: Partial<WidgetSettingsProps> = {}) {
    const onDone = vi.fn<(change: WidgetChange) => void>()
    draw(
      <WidgetSettings
        widget={widget('one00001', widgetId, [101])}
        name="Lamp"
        ownName="Lamp"
        pages={PAGES}
        size={{ w: 2, h: 1 }}
        columns={12}
        editing={EDITING}
        onDone={onDone}
        onClose={() => undefined}
        {...over}
      />,
    )
    fireEvent.click(screen.getByRole('tab', { name: 'Look' }))
    return () => {
      fireEvent.click(screen.getByRole('button', { name: 'Done' }))
      return onDone.mock.lastCall?.[0]
    }
  }
  const choicesOf = (name: string): HTMLElement[] => {
    fireEvent.click(screen.getByRole('combobox', { name }))
    return screen.getAllByRole('option')
  }
  const choose = (name: string, choice: string): void => {
    const found = choicesOf(name).find(({ textContent }) => textContent === choice)
    if (!found) throw new Error(`"${name}" does not offer "${choice}"`)
    fireEvent.click(found)
  }

  it('is stored whole, with what the other tab holds', () => {
    const done = openLook('device-tile')
    fireEvent.click(screen.getByRole('switch', { name: 'Show the name' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Name' }), { target: { value: ' Moss ' } })
    fireEvent.click(screen.getByRole('radio', { name: 'Green' }))
    choose('When I press it', 'Opens another page')
    choose('Page', 'Hall')
    expect(done()).toEqual({
      config: { title: 'Moss' },
      devices: [101],
      size: { w: 2, h: 1 },
      options: {
        look: { title: 'hidden', accent: 'success' },
        tap: { kind: 'page', pageId: 'pagehall' },
      },
    })
  })

  it('offers an icon and its colour only where the widget draws one', () => {
    openLook('device-tile')
    expect(screen.getByRole('button', { name: 'Choose the icon' })).toBeTruthy()
    cleanup()
    openLook('camera')
    expect(screen.queryByRole('button', { name: 'Choose the icon' })).toBeNull()
    expect(screen.queryByRole('radio', { name: 'Green' })).toBeNull()
  })

  it('offers a tap only on what it can open', () => {
    openLook('device-tile')
    expect(choicesOf('When I press it')).toHaveLength(4)
    cleanup()
    openLook('device-tile', {
      editing: { ...EDITING, isAdmin: false },
      pages: [],
    })
    expect(choicesOf('When I press it')).toHaveLength(2)
  })
})

const pick = (name: string, choice: string): void => {
  fireEvent.click(screen.getByRole('combobox', { name }))
  fireEvent.click(screen.getByRole('option', { name: choice }))
}

describe('a widget of no device', () => {
  function open(widgetId: string, config: Record<string, unknown> = {}, size = { w: 4, h: 1 }) {
    const onDone = vi.fn<(change: WidgetChange) => void>()
    const nothing = (): void => undefined
    draw(
      // The page the editor stands on: the tile drawn beside its settings asks it for its device.
      <PageTilesContext.Provider
        value={{
          tileOf: () => ({ status: 'pending' }),
          stale: false,
          connected: true,
          reload: nothing,
          replace: nothing,
          settle: nothing,
        }}
      >
        <WidgetSettings
          widget={widget('one00001', widgetId, [], config)}
          name="One"
          ownName="One"
          pages={[]}
          size={size}
          columns={12}
          editing={EDITING}
          onDone={onDone}
          onClose={() => undefined}
        />
      </PageTilesContext.Provider>,
    )
    return () => {
      fireEvent.click(screen.getByRole('button', { name: 'Done' }))
      return onDone.mock.lastCall?.[0]
    }
  }

  it('is not asked for one, and stores none', () => {
    const done = open('clock')
    expect(screen.queryByRole('button', { name: 'Pick 101' })).toBeNull()
    expect(done()).toMatchObject({ devices: [], config: {} })
  })
  it('keeps the text of a note as it is typed', () => {
    const done = open('note', { kept: 1 })
    const text = 'Keys\n  under the mat'
    fireEvent.change(screen.getByRole('textbox', { name: 'Text' }), { target: { value: text } })
    expect(done()?.config).toEqual({ kept: 1, text })
  })
  it('stores the calendars picked, and nothing for all of them', () => {
    const done = open('agenda', { calendarIds: ['home'] })
    fireEvent.click(screen.getByRole('checkbox', { name: /Work/ }))
    expect(done()?.config).toEqual({ calendarIds: ['home', 'work'] })
    cleanup()
    const none = open('agenda', { calendarIds: ['home'] })
    fireEvent.click(screen.getByRole('checkbox', { name: /Home/ }))
    expect(none()?.config).toEqual({})
  })
  it('is not done by Enter in the search of its calendars, but is in its name', () => {
    open('agenda')
    // False: what the browser would do with the key, send the form, was prevented.
    expect(fireEvent.keyDown(screen.getByRole('textbox', { name: 'Search' }), ENTER)).toBe(false)
    fireEvent.click(screen.getByRole('tab', { name: 'Look' }))
    expect(fireEvent.keyDown(screen.getByRole('textbox', { name: 'Name' }), ENTER)).toBe(true)
  })
  it('keeps a zone this version does not list', () => {
    expect(open('clock', { timeZone: 'Moon/Crater' })()?.config).toEqual({
      timeZone: 'Moon/Crater',
    })
  })
  it('asks what a tile of what needs a hand shows and under what a battery is low', () => {
    const done = open('attention', { kept: 1 })
    pick('Show', 'Batteries')
    pick('Battery low under', '30%')
    expect(done()?.config).toEqual({ kept: 1, show: 'batteries', batteryPercent: 30 })
    cleanup()
    // What is the default is not stored, and a threshold means nothing where no battery is shown.
    const back = open('attention', { show: 'batteries', batteryPercent: 30 })
    pick('Battery low under', 'As the notifications')
    pick('Show', 'To fix')
    expect(back()?.config).toEqual({})
    pick('Show', 'Offline')
    expect(screen.queryByRole('combobox', { name: 'Battery low under' })).toBeNull()
  })
  it('keeps a battery threshold this version does not offer', () => {
    const done = open('attention', { batteryPercent: 17 })
    expect(
      screen.getByRole<HTMLButtonElement>('combobox', { name: 'Battery low under' }).value,
    ).toBe('17')
    expect(done()?.config).toEqual({ batteryPercent: 17 })
  })
  it('asks which view the tile of the system shows', () => {
    const done = open('system')
    pick('Show', 'Recordings')
    expect(done()?.config).toEqual({ view: 'recordings' })
  })
  it('offers no look for the tile of the system, which draws no name and opens nothing of a choice', () => {
    open('system')
    expect(screen.queryByRole('tab', { name: 'Look' })).toBeNull()
    expect(screen.getByRole('tab', { name: 'When it shows' })).toBeTruthy()
    cleanup()
    open('attention')
    expect(screen.getByRole('tab', { name: 'Look' })).toBeTruthy()
  })
  it('draws both from an invented house while they are set: nothing of the home is read for it', () => {
    open('attention', {}, { w: 4, h: 2 })
    const drawn = within(screen.getByRole('region', { name: /Preview/ }))
    expect(drawn.getAllByText('Cellar door').length).toBeGreaterThan(0)
    pick('Show', 'Offline')
    expect(drawn.queryByText('Cellar door')).toBeNull()
    expect(drawn.getAllByText('Garden plug').length).toBeGreaterThan(0)
    cleanup()
    open('system', { view: 'cluster' }, { w: 4, h: 2 })
    const nodes = within(screen.getByRole('region', { name: /Preview/ }))
    expect(nodes.getAllByText('Study').length).toBeGreaterThan(0)
  })
  it('has a colour for its icon only when it draws one, without a word about states', () => {
    open('agenda')
    fireEvent.click(screen.getByRole('tab', { name: 'Look' }))
    expect(screen.getByRole('radio', { name: 'Green' })).toBeTruthy()
    expect(screen.queryByText(/At rest/)).toBeNull()
    cleanup()
    open('note')
    fireEvent.click(screen.getByRole('tab', { name: 'Look' }))
    expect(screen.queryByRole('radio', { name: 'Green' })).toBeNull()
    expect(screen.queryByRole('switch', { name: 'Show the name' })).toBeNull()
  })
})

describe('a widget of several cameras', () => {
  function open() {
    const onDone = vi.fn<(change: WidgetChange) => void>()
    draw(
      <WidgetSettings
        widget={widget('one00001', 'camera-events', [101])}
        name="Events"
        ownName="Events"
        pages={[]}
        size={{ w: 4, h: 3 }}
        columns={12}
        editing={EDITING}
        onDone={onDone}
        onClose={() => undefined}
      />,
    )
    return onDone
  }
  const press = (name: RegExp) => fireEvent.click(screen.getByRole('checkbox', { name }))

  it('takes more of them', () => {
    const onDone = open()
    press(/Cam 102/)
    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    expect(onDone.mock.lastCall?.[0]).toMatchObject({ devices: [101, 102] })
  })
  it('is not done without any', () => {
    const onDone = open()
    press(/Cam 101/)
    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    expect(onDone).not.toHaveBeenCalled()
    expect(screen.getByText('Choose at least one camera.')).toBeTruthy()
  })
})

function tileSettings(
  shown: DeviceTile,
  size: WidgetSettingsProps['size'],
  widgetId = 'device-tile',
) {
  const onDone = vi.fn<(change: WidgetChange) => void>()
  const nothing = (): void => undefined
  draw(
    <ConfirmDialogProvider>
      <PageTilesContext.Provider
        value={{
          tileOf: () => ({ status: 'ok', tile: shown }),
          stale: false,
          connected: true,
          reload: nothing,
          replace: nothing,
          settle: nothing,
        }}
      >
        <WidgetSettings
          widget={widget('tile0001', widgetId, [101])}
          name="Lamp"
          ownName="Lamp"
          pages={[]}
          size={size}
          columns={4}
          editing={EDITING}
          styling={{ scaleOf: () => null, cellPx: 80, onDevice: nothing }}
          onDone={onDone}
          onClose={nothing}
        />
      </PageTilesContext.Provider>
    </ConfirmDialogProvider>,
  )
  const pick = (field: string | RegExp, label: RegExp): void => {
    fireEvent.click(screen.getByRole('combobox', { name: field }))
    fireEvent.click(screen.getByRole('option', { name: label }))
  }
  return { onDone, pick }
}

it('a widget that can have a style has no size to choose, and one that cannot has', () => {
  tileSettings(dimmerOn(101), { w: 2, h: 1 })
  expect(screen.queryByRole('combobox', { name: /^Size/ })).toBeNull()
  cleanup()
  tileSettings(dimmerOn(101), { w: 4, h: 4 }, 'device-card')
  expect(screen.getByRole('combobox', { name: /^Size/ })).toBeTruthy()
})

it('in one cell it asks which line to show, and stores the choice', () => {
  const field = 'Line under the icon'
  tileSettings(dimmerOn(101), { w: 2, h: 1 })
  expect(screen.queryByRole('combobox', { name: field })).toBeNull()
  cleanup()
  const { onDone, pick } = tileSettings(dimmerOn(101), { w: 1, h: 1 })
  expect(screen.getByRole('combobox', { name: field }).textContent).toContain('Value')
  pick(field, /Name/)
  fireEvent.click(screen.getByRole('button', { name: /Done/ }))
  expect(onDone.mock.calls[0]?.[0]).toMatchObject({
    config: { line: 'name' },
    size: { w: 1, h: 1 },
  })
})
