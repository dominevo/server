/** How a device looks is chosen with the widget in sight: when it is added, and in its settings. */
import type { DeviceTile } from '@dominevo/types'
import type { DashboardWidget } from '@dominevo/types/client'
import { ConfirmDialogProvider } from '@dominevo/ui-library'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { type ReactNode, useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render } from '../../__fixtures__/in-host'
import '../../../i18n'
import { alarmHome, dimmerOn } from '../../__fixtures__/controls'
import { widget } from '../../__fixtures__/documents'
import { NO_CONTAINERS } from '../../__fixtures__/no-containers'
import { forbidden } from '../../__fixtures__/person-client'
import {
  camera,
  lockLocked,
  offline,
  playerPlaying,
  reading,
  scene,
} from '../../__fixtures__/tiles'
import { type PageTiles, PageTilesContext, type TileRead } from '../../data/page-tiles'
import { cardScaleOf } from '../../model/card-scales'
import type { GridSize } from '../../model/layout'
import { ownSubjectOf, scaleOf } from '../../model/style-sizes'
import { widgetSubjectOf } from '../../model/style-subject'
import type { ScaleOfTile } from '../../widgets/style/use-widget-scale'
import { AddDeviceDialog } from '../AddDeviceDialog'
import { previewGeometry } from '../StylePreview'
import { type WidgetChange, WidgetSettings } from '../WidgetSettings'

const hub = vi.hoisted(
  (): {
    modes: number | null
    run: ReturnType<typeof vi.fn>
    listSeries: ReturnType<typeof vi.fn>
  } => ({ modes: 4, run: vi.fn(), listSeries: vi.fn() }),
)
const scaleOfTile: ScaleOfTile = (one, tile, style) =>
  (style === 'full' && tile && cardScaleOf(tile)) ||
  scaleOf(tile ? widgetSubjectOf(one, tile) : (ownSubjectOf(one) ?? 'other'), style, hub.modes)

vi.mock('../../widgets/style/use-widget-scale', () => ({ useScaleOfTile: () => scaleOfTile }))
vi.mock('../../widgets/use-element-size', () => ({
  useElementSize: () => ({ ref: () => undefined, size: { width: 340, height: 302 } }),
}))
vi.mock('../../../contexts/auth-context', () => ({
  useAuth: () => ({ user: { id: 'bob', username: 'bob', isAdmin: false } }),
}))
vi.mock('../../widgets/use-tile-commands', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../widgets/use-tile-commands')>()),
  useTileCommands: () => ({ ask: hub.run, blocked: false, connected: true, problem: null }),
}))
vi.mock('../../widgets/large/use-large-detail', () => ({
  useLargeDetail: () => ({ ofRow: () => [], find: () => undefined }),
}))
vi.mock('../../data/use-device-status', () => ({
  useDeviceStatus: () => ({ status: 'pending' }),
}))
vi.mock('@dominevo/ui-library', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dominevo/ui-library')>()),
  useTrpcClient: () => ({
    deviceHistory: { listSeries: { query: hub.listSeries } },
    deviceTiles: { listSections: { query: async () => NO_CONTAINERS } },
  }),
  DeviceValuePicker: (props: { onChange: (picked: { deviceId: number }) => void }) =>
    [1, 2].map((deviceId) => (
      <button key={deviceId} type="button" onClick={() => props.onChange({ deviceId })}>
        {`Pick ${deviceId}`}
      </button>
    )),
}))

beforeEach(() => {
  hub.modes = 4
  hub.run.mockReset()
  hub.listSeries.mockReset().mockResolvedValue([])
})
afterEach(cleanup)

type Reads = Readonly<Record<number, TileRead>>
const ok = (tile: DeviceTile): TileRead => ({ status: 'ok', tile })
const reload = vi.fn()

function Tiles({ reads, children }: { readonly reads: Reads; readonly children: ReactNode }) {
  const nothing = (): void => undefined
  const page: PageTiles = {
    tileOf: (id) => reads[id] ?? { status: 'pending' },
    stale: false,
    connected: true,
    reload,
    replace: nothing,
    settle: nothing,
  }
  const [queries] = useState(
    () => new QueryClient({ defaultOptions: { queries: { retry: false } } }),
  )
  return (
    <QueryClientProvider client={queries}>
      <ConfirmDialogProvider>
        <PageTilesContext.Provider value={page}>{children}</PageTilesContext.Provider>
      </ConfirmDialogProvider>
    </QueryClientProvider>
  )
}

const NEW = widget('tile0001', 'device-tile', [1])
const BATHROOM = reading(1, 'temperature', 'Bathroom', '21.4°')
const seriesOf = (key: string, kind: 'gauge' | 'enum') => ({
  key,
  scope: '',
  kind,
  unit: null,
  displayName: key,
  source: 'cap',
  values: kind === 'enum' ? ['locked', 'unlocked'] : null,
  firstTs: 0,
  lastTs: 0,
})
const LOCK_STATE = seriesOf('cap:lock-control.state', 'enum')
const LOCK_BATTERY = seriesOf('cap:battery.level', 'gauge')
const preview = (): HTMLElement => screen.getByRole('region', { name: /^Preview/ })
const styles = (): (string | null)[] =>
  screen.queryAllByRole('radio').map(({ textContent }) => textContent)
const pick = (name: string): boolean => fireEvent.click(screen.getByRole('radio', { name }))
const add = (): HTMLElement => screen.getByRole('button', { name: 'Add' })

function adding(reads: Reads, columns = 4, isAdmin = false) {
  const onDone = vi.fn<(one: DashboardWidget, size: GridSize) => void>()
  function Adding(): ReactNode {
    const [one, setOne] = useState(NEW)
    return (
      <AddDeviceDialog
        callerId="bob"
        isAdmin={isAdmin}
        widget={one}
        columns={columns}
        cellPx={83}
        onDevice={(id) => setOne({ ...one, devices: [id] })}
        onDone={onDone}
        onClose={() => undefined}
      />
    )
  }
  const shown = render(
    <Tiles reads={reads}>
      <Adding />
    </Tiles>,
  )
  const reread = (next: Reads): void =>
    shown.rerender(
      <Tiles reads={next}>
        <Adding />
      </Tiles>,
    )
  return { onDone, reread }
}

describe('adding a device', () => {
  it('starts from its control, and adds what was shown', () => {
    const { onDone } = adding({ 1: ok(dimmerOn(1)) })
    expect(styles()).toEqual(['Simple', 'Control'])
    expect(screen.getByRole('radio', { name: 'Control' })).toBeChecked()
    expect(preview()).toHaveAccessibleName('Preview, 2 by 3 cells')
    expect(screen.getByRole('dialog').textContent).toContain('Goes in as 2×3.')
    fireEvent.click(add())
    expect(onDone).toHaveBeenCalledWith({ ...NEW, look: { style: 'control' } }, { w: 2, h: 3 })
  })

  it('draws the other style at its own size', () => {
    const { onDone } = adding({ 1: ok(dimmerOn(1)) })
    pick('Simple')
    expect(preview()).toHaveAccessibleName('Preview, 2 by 1 cells')
    expect(within(preview()).queryByRole('slider', { hidden: true })).toBeNull()
    fireEvent.click(add())
    expect(onDone).toHaveBeenCalledWith({ ...NEW, look: { style: 'simple' } }, { w: 2, h: 1 })
  })

  it('has a picture that cannot be pressed', () => {
    adding({ 1: ok(dimmerOn(1)) })
    const [button] = within(preview()).getAllByRole('button', { hidden: true })
    expect(button?.closest('[inert]')).not.toBeNull()
  })

  it('says it is reading, and adds nothing yet', () => {
    const { reread, onDone } = adding({})
    expect(screen.getByRole('dialog').textContent).toContain('Reading the device…')
    expect(preview()).toHaveAttribute('aria-busy', 'true')
    expect(add()).toBeDisabled()
    reread({ 1: ok(lockLocked(1)) })
    expect(add()).toBeEnabled()
    fireEvent.click(add())
    expect(onDone.mock.lastCall?.[1]).toEqual({ w: 2, h: 2 })
  })

  it('waits for the modes of an alarm: its size depends on them', () => {
    hub.modes = null
    const { reread } = adding({ 1: ok(alarmHome(1)) })
    expect(add()).toBeDisabled()
    hub.modes = 6
    reread({ 1: ok(alarmHome(1)) })
    expect(screen.getByRole('dialog').textContent).toContain('from 2×3 to 4×3')
  })

  it('one that was not read is not said to be reading, and can be asked again', () => {
    adding({ 1: { status: 'failed' } })
    expect(screen.getByRole('dialog').textContent).not.toContain('Reading')
    expect(add()).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('one that is away can be added, and is drawn away', () => {
    adding({ 1: ok(offline(1)) })
    expect(preview().textContent).toContain('Not reachable')
    expect(screen.getByRole('dialog').textContent).toContain('The controls appear when it is back')
    pick('Simple')
    expect(screen.getByRole('dialog').textContent).toContain('It does not answer now')
    expect(screen.getByRole('dialog').textContent).not.toContain('The controls appear')
    expect(add()).toBeEnabled()
  })

  it('starts a reading from its chart, for who is not an administrator too', async () => {
    const { onDone } = adding({ 1: ok(BATHROOM) })
    await waitFor(() => expect(hub.listSeries).toHaveBeenCalledWith({ deviceId: 1 }))
    expect(styles()).toEqual(['Simple', 'Chart'])
    expect(screen.getByRole('dialog').textContent).toContain('The value and how it has changed.')
    expect(preview().textContent).toContain('21.4°')
    fireEvent.click(add())
    expect(onDone).toHaveBeenCalledWith({ ...NEW, look: { style: 'chart' } }, { w: 4, h: 2 })
  })

  it('adds the picture of a camera as its own widget, and without it a tile', async () => {
    const { onDone } = adding({ 1: ok(camera(1)) })
    await waitFor(() => expect(styles()).toEqual(['Simple', 'Image']))
    expect(screen.getByRole('radio', { name: 'Image' })).toBeChecked()
    expect(screen.getByRole('dialog').textContent).toContain('Tap it to see it live.')
    fireEvent.click(add())
    expect(onDone).toHaveBeenCalledWith(
      { ...NEW, widgetId: 'camera', look: { style: 'image' } },
      { w: 4, h: 2 },
    )
    pick('Simple')
    fireEvent.click(add())
    expect(onDone).toHaveBeenLastCalledWith({ ...NEW, look: { style: 'simple' } }, { w: 2, h: 1 })
  })

  it('offers a player its cover, and the keys of the remote it has, after its controls', () => {
    const { onDone } = adding({ 1: ok(playerPlaying(1)) })
    expect(styles()).toEqual(['Simple', 'Control', 'Remote', 'Image'])
    expect(screen.getByRole('radio', { name: 'Control' })).toBeChecked()
    pick('Image')
    expect(screen.getByRole('dialog').textContent).toContain('The cover of what is playing.')
    fireEvent.click(add())
    expect(onDone.mock.lastCall?.[1]).toEqual({ w: 4, h: 3 })
  })

  it('offers no chart of a device whose history the hub refuses', async () => {
    hub.listSeries.mockRejectedValue(forbidden())
    adding({ 1: ok(BATHROOM) })
    await waitFor(() => expect(styles()).toEqual([]))
    expect(preview()).toHaveAccessibleName('Preview, 2 by 1 cells')
  })

  it('takes neither a history not answered yet nor one that failed for a refusal', async () => {
    hub.listSeries.mockReturnValue(new Promise(() => undefined))
    adding({ 1: ok(BATHROOM) })
    expect(styles()).toEqual(['Simple', 'Chart'])
    cleanup()
    hub.listSeries.mockReset().mockRejectedValue(new Error('no answer'))
    adding({ 1: ok(BATHROOM) })
    await waitFor(() => expect(hub.listSeries).toHaveBeenCalled())
    await act(async () => undefined)
    expect(styles()).toEqual(['Simple', 'Chart'])
  })

  it('offers the day of a lock unless the hub answers that it keeps none, and never starts from it', async () => {
    adding({ 1: ok(lockLocked(1)) })
    // Not answered yet is not a no.
    expect(styles()).toContain('Chart')
    await waitFor(() => expect(styles()).not.toContain('Chart'))
    cleanup()
    hub.listSeries.mockResolvedValue([LOCK_STATE, LOCK_BATTERY])
    adding({ 1: ok(lockLocked(1)) })
    await waitFor(() => expect(styles()).toContain('Chart'))
    expect(screen.getByRole('radio', { name: 'Control' })).toBeChecked()
  })

  it('takes a list of readings that was not read for neither a yes nor a no', async () => {
    hub.listSeries.mockRejectedValue(new Error('no answer'))
    adding({ 1: ok(lockLocked(1)) })
    pick('Chart')
    const again = (await screen.findAllByRole('button', { name: /again/i })).at(-1)
    expect(styles()).toContain('Chart')
    const asked = hub.listSeries.mock.calls.length
    if (again) fireEvent.click(again)
    await waitFor(() => expect(hub.listSeries.mock.calls.length).toBeGreaterThan(asked))
  })

  it('asks which reading its chart is of, and adds it with that one', async () => {
    hub.listSeries.mockResolvedValue([LOCK_STATE, LOCK_BATTERY])
    const { onDone } = adding({ 1: ok(lockLocked(1)) })
    await waitFor(() => expect(styles()).toContain('Chart'))
    expect(screen.queryByRole('combobox')).toBeNull()
    pick('Chart')
    fireEvent.click(screen.getByRole('combobox'))
    fireEvent.click(await screen.findByRole('option', { name: /battery/i }))
    fireEvent.click(add())
    expect(onDone.mock.lastCall?.[0]).toEqual({
      ...NEW,
      look: { style: 'chart' },
      config: { ...NEW.config, series: LOCK_BATTERY.key },
    })
    // The reading of one device is not that of the next.
    pick('Control')
    fireEvent.click(add())
    expect(onDone.mock.lastCall?.[0].config).not.toHaveProperty('series')
  })

  it('reads no history of what has no chart of it', async () => {
    adding({ 1: ok(dimmerOn(1)) })
    await act(async () => undefined)
    expect(hub.listSeries).not.toHaveBeenCalled()
  })

  it('asks nothing where there is one style', () => {
    adding({ 1: ok(scene(1)) })
    expect(styles()).toEqual([])
    expect(preview()).toHaveAccessibleName('Preview, 2 by 1 cells')
  })

  it('keeps the chosen style for another device that has it', () => {
    adding({ 1: ok(dimmerOn(1)), 2: ok(lockLocked(2)) })
    pick('Simple')
    fireEvent.click(screen.getByRole('button', { name: 'Pick 2' }))
    expect(screen.getByRole('radio', { name: 'Simple' })).toBeChecked()
    expect(preview().textContent).toContain('Front door')
  })

  it('offers the whole card to administrators, whose the hub gives what is on it', async () => {
    const { onDone } = adding({ 1: ok(dimmerOn(1)) }, 4, true)
    expect(styles()).toEqual(['Simple', 'Control', 'Complete'])
    expect(screen.getByRole('radio', { name: 'Control' })).toBeChecked()
    pick('Complete')
    expect(screen.getByRole('dialog').textContent).toContain('The whole card of the device')
    expect(screen.getByRole('dialog').textContent).toContain('Goes in as 4×5.')
    fireEvent.click(add())
    expect(onDone).toHaveBeenCalledWith({ ...NEW, look: { style: 'full' } }, { w: 4, h: 5 })
    cleanup()
    // Its picture is what a camera has.
    adding({ 1: ok(camera(1)) }, 4, true)
    await waitFor(() => expect(styles()).toEqual(['Simple', 'Image']))
  })

  it('goes in a narrow section at a size that fits it', () => {
    const { onDone } = adding({ 1: ok(alarmHome(1)) }, 2)
    fireEvent.click(add())
    expect(onDone.mock.lastCall?.[1]).toEqual({ w: 2, h: 2 })
  })
})

describe('the settings', () => {
  function open(
    one: DashboardWidget,
    size: GridSize,
    tile: DeviceTile = dimmerOn(1),
    isAdmin = false,
  ) {
    const onDone = vi.fn<(change: WidgetChange) => void>()
    render(
      <Tiles reads={{ 1: ok(tile) }}>
        <WidgetSettings
          widget={one}
          name="Lamp"
          ownName="Lamp"
          pages={[]}
          size={size}
          columns={12}
          editing={{ callerId: 'a', dashboardId: 'd', isAdmin, breakpoint: 'desktop' }}
          styling={{ scaleOf: scaleOfTile, cellPx: 83, onDevice: () => undefined }}
          onDone={onDone}
          onClose={() => undefined}
        />
      </Tiles>,
    )
    const done = (): WidgetChange | undefined => {
      fireEvent.click(screen.getByRole('button', { name: 'Done' }))
      return onDone.mock.lastCall?.[0]
    }
    return { done, onDone }
  }
  const control = { ...NEW, look: { style: 'control' } }

  it('leave one without a style as it is', () => {
    const { done } = open({ ...NEW, look: { title: 'hidden' } }, { w: 3, h: 2 })
    expect(styles()).toEqual(['As now', 'Simple', 'Control'])
    expect(screen.getByRole('radio', { name: 'As now' })).toBeChecked()
    const change = done()
    expect(change).toMatchObject({ size: { w: 3, h: 2 }, options: { look: { title: 'hidden' } } })
    expect(change?.options.look).not.toHaveProperty('style')
    expect(change?.sizes).toBeUndefined()
  })

  it('offer the whole card to administrators, and not for a widget of one side of its device', () => {
    const { done } = open(control, { w: 2, h: 3 }, dimmerOn(1), true)
    pick('Complete')
    expect(screen.getByRole('dialog').textContent).toContain('From 2×3 it becomes 4×4')
    // The card has a drawing of its own.
    fireEvent.click(screen.getByRole('tab', { name: 'Look' }))
    expect(screen.queryByText('Icon')).toBeNull()
    expect(done()).toMatchObject({ size: { w: 4, h: 4 }, options: { look: { style: 'full' } } })
    cleanup()
    const battery = { ...widget('tile0001', 'battery', [1]), look: { style: 'chart' } }
    open(battery, { w: 2, h: 2 }, dimmerOn(1), true)
    expect(styles()).toEqual(['Simple', 'Chart'])
  })

  it('keep the whole card for who would not be offered it', () => {
    const card = { ...NEW, look: { style: 'full' } }
    const { done } = open(card, { w: 4, h: 5 })
    expect(styles()).toEqual(['Simple', 'Control', 'Complete'])
    expect(screen.getByRole('radio', { name: 'Complete' })).toBeChecked()
    expect(done()).toMatchObject({ size: { w: 4, h: 5 }, options: { look: { style: 'full' } } })
  })

  it('give a style and the nearest of its sizes, said before', () => {
    const { done } = open(control, { w: 4, h: 2 })
    expect(styles()).toEqual(['Simple', 'Control'])
    pick('Simple')
    expect(screen.getByRole('dialog').textContent).toContain('From 4×2 it becomes 4×1')
    expect(preview()).toHaveAccessibleName('Preview, 4 by 1 cells')
    const change = done()
    expect(change).toMatchObject({ size: { w: 4, h: 1 }, options: { look: { style: 'simple' } } })
    expect(change?.sizes).toContainEqual({ w: 1, h: 1 })
  })

  it('wait for the sizes of the style: nothing is stored without them', () => {
    hub.modes = null
    const { done } = open({ ...NEW }, { w: 3, h: 2 }, alarmHome(1))
    pick('Control')
    expect(screen.getByRole('button', { name: 'Done' })).toBeDisabled()
    expect(done()).toBeUndefined()
    pick('Simple')
    expect(done()).toMatchObject({ size: { w: 3, h: 1 }, options: { look: { style: 'simple' } } })
  })

  it('ask for the line of one cell only where it is drawn', () => {
    open({ ...NEW, look: { style: 'simple' } }, { w: 1, h: 1 })
    expect(screen.getByRole('combobox', { name: 'Line under the icon' })).toBeTruthy()
    cleanup()
    open(control, { w: 1, h: 1 })
    expect(screen.queryByRole('combobox', { name: 'Line under the icon' })).toBeNull()
  })

  it('keep a size out of scale while the style is not touched', () => {
    const change = open(control, { w: 3, h: 4 }).done()
    expect(change).toMatchObject({ size: { w: 3, h: 4 } })
    expect(change?.sizes).toBeUndefined()
  })

  it('offer the chart to who may read it, and keep it for who may not', async () => {
    const chart = { ...NEW, look: { style: 'chart' } }
    open({ ...NEW, look: { style: 'simple' } }, { w: 2, h: 1 }, BATHROOM)
    await waitFor(() => expect(hub.listSeries).toHaveBeenCalledWith({ deviceId: 1 }))
    expect(styles()).toEqual(['Simple', 'Chart'])
    cleanup()
    hub.listSeries.mockRejectedValue(forbidden())
    open({ ...NEW, look: { style: 'simple' } }, { w: 2, h: 1 }, BATHROOM)
    // One style is nothing to choose.
    await waitFor(() => expect(styles()).toEqual([]))
    cleanup()
    const { done } = open(chart, { w: 6, h: 3 }, BATHROOM)
    expect(screen.getByRole('radio', { name: 'Chart' })).toBeChecked()
    expect(done()).toMatchObject({ size: { w: 6, h: 3 }, options: { look: { style: 'chart' } } })
  })

  it('ask which reading a chart is of', async () => {
    const humidity = seriesOf('cap:humidity-sensor.humidity', 'gauge')
    hub.listSeries.mockResolvedValue([
      seriesOf('cap:temperature-sensor.temperature', 'gauge'),
      humidity,
    ])
    const { done } = open({ ...NEW, look: { style: 'chart' } }, { w: 4, h: 2 }, BATHROOM)
    await act(async () => undefined)
    const [choice] = screen.getAllByRole('combobox').slice(-1)
    if (choice) fireEvent.click(choice)
    fireEvent.click(await screen.findByRole('option', { name: /humidity/i }))
    expect(done()).toMatchObject({ config: { series: humidity.key } })
  })

  it('of a camera ask how the picture fills it only where there is one', async () => {
    const one = widget('tile0001', 'camera', [1])
    const fit = (): HTMLElement | null => screen.queryByRole('combobox', { name: 'Image' })
    open({ ...one, look: { style: 'image' } }, { w: 4, h: 2 }, camera(1))
    await waitFor(() => expect(styles()).toEqual(['Simple', 'Image']))
    expect(fit()).not.toBeNull()
    pick('Simple')
    expect(fit()).toBeNull()
  })

  describe('of a camera', () => {
    const picture = {
      ...widget('tile0001', 'camera', [1], { title: 'Garden', fit: 'contain' }),
      look: { style: 'image' },
    }
    const simple = {
      ...widget('tile0001', 'device-tile', [1], { title: 'Garden', line: 'name' }),
      look: { style: 'simple' },
    }

    it('make its picture a tile, which opens the camera to nobody', () => {
      const { done } = open(picture, { w: 4, h: 2 }, camera(1))
      pick('Simple')
      expect(preview().querySelector('[data-camera-state="idle"]')?.closest('p')).not.toBeNull()
      expect(done()).toMatchObject({
        becomes: 'device-tile',
        config: { title: 'Garden' },
        options: { look: { style: 'simple' } },
        size: { w: 4, h: 1 },
      })
    })

    it('make a tile of it its picture', async () => {
      const { done } = open(simple, { w: 1, h: 1 }, camera(1))
      await waitFor(() => expect(styles()).toEqual(['Simple', 'Image']))
      pick('Image')
      expect(screen.getByRole('combobox', { name: 'Image' })).toBeTruthy()
      const change = done()
      expect(change).toMatchObject({ becomes: 'camera', size: { w: 2, h: 1 } })
      expect(change?.config).toEqual({ title: 'Garden' })
    })

    it('change nothing when the style is chosen back, or nothing is chosen', () => {
      const { done } = open(picture, { w: 4, h: 2 }, camera(1))
      pick('Simple')
      pick('Image')
      const back = done()
      expect(back).not.toHaveProperty('becomes')
      expect(back?.config).toEqual(picture.config)
      cleanup()
      const plain = widget('tile0001', 'camera', [1], { fit: 'contain' })
      expect(open(plain, { w: 4, h: 2 }, camera(1)).done()).not.toHaveProperty('becomes')
    })

    it('that are cancelled store nothing', () => {
      const { onDone } = open(picture, { w: 4, h: 2 }, camera(1))
      pick('Simple')
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
      expect(onDone).not.toHaveBeenCalled()
    })
  })

  it('of a battery offer its bar to everybody, in its own words', () => {
    open({ ...widget('tile0001', 'battery', [1]), look: { style: 'chart' } }, { w: 2, h: 2 })
    expect(styles()).toEqual(['Simple', 'Chart'])
    expect(screen.getByRole('dialog').textContent).toContain('How much is left, as a bar.')
  })

  it('of the energy and of the weather offer their chart to everybody, in their own words', () => {
    const energy = { ...widget('tile0001', 'energy', [1]), look: { style: 'chart' } }
    open(energy, { w: 4, h: 2 }, { ...offline(1), kind: 'energy' })
    expect(styles()).toEqual(['Simple', 'Chart'])
    expect(screen.getByRole('dialog').textContent).toContain('Where it comes from')
    cleanup()
    // Of no device: nothing is read before its styles are known.
    const { done } = open(widget('tile0001', 'weather', []), { w: 4, h: 2 })
    expect(styles()).toEqual(['As now', 'Simple', 'Chart'])
    pick('Simple')
    expect(screen.getByRole('dialog').textContent).toContain('The weather now.')
    expect(done()).toMatchObject({ size: { w: 4, h: 1 }, options: { look: { style: 'simple' } } })
  })

  it('of a room and of its lights offer their controls, and keep which room it is', () => {
    for (const [kind, words] of [
      ['room', 'How the room is.'],
      ['room-lights', 'How many are on.'],
    ] as const) {
      const one = widget('tile0001', kind, [], { roomId: 'living' })
      const { done } = open({ ...one, look: { style: 'control' } }, { w: 4, h: 2 })
      expect(styles()).toEqual(['Simple', 'Control'])
      pick('Simple')
      expect(screen.getByRole('dialog').textContent).toContain(words)
      expect(done()).toMatchObject({
        config: { roomId: 'living' },
        size: { w: 4, h: 1 },
        options: { look: { style: 'simple' } },
      })
      cleanup()
    }
  })

  it('keep a style of a later version', () => {
    const { done } = open({ ...NEW, look: { style: 'hologram' } }, { w: 2, h: 1 })
    expect(screen.getByRole('radio', { name: 'As now' })).toBeChecked()
    expect(done()?.options.look).toMatchObject({ style: 'hologram' })
  })

  it('show the widget under every tab', () => {
    open(control, { w: 2, h: 3 })
    for (const tab of screen.getAllByRole('tab')) {
      fireEvent.mouseDown(tab, { button: 0 })
      expect(preview()).toBeTruthy()
    }
  })
})

describe('the room of the preview', () => {
  it('is made of the cells of the page, which give way a little on a phone', () => {
    expect(previewGeometry({ w: 2, h: 3 }, 400, 83)).toEqual({ columns: 4, cell: 83, scale: 1 })
    expect(previewGeometry({ w: 2, h: 3 }, 330, 83)).toEqual({ columns: 4, cell: 75, scale: 1 })
  })

  it('shows what is wider or taller made smaller, whole', () => {
    expect(previewGeometry({ w: 8, h: 2 }, 367, 83)).toMatchObject({ cell: 83, scale: 0.5 })
    expect(previewGeometry({ w: 2, h: 6 }, 400, 83).scale).toBeCloseTo(302 / 614)
  })
})
