/** "From installed addons": what is listed, what it says without a list, and what it adds. */
import type { DashboardWidget, GridItem } from '@dominevo/types/client'
import type { WidgetMetadataEntry, WidgetRegistry } from '@dominevo/ui-library'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { addonWidget, listed, registryOf } from '../../__fixtures__/addon-widgets'
import { at, pos } from '../../__fixtures__/documents'
import { createFakePort } from '../../data/fake-port'
import type { DashboardsPort } from '../../data/port'
import { mouse } from '../../grid/__tests__/grid-host'
import { openAt } from '../../view/__tests__/view-host'

const page = vi.hoisted(() => ({
  registry: null as WidgetRegistry | null,
  listAddons: vi.fn(),
}))
vi.mock('../../../contexts/auth-context', () => ({
  useAuth: () => ({ user: { id: 'alice', username: 'alice', isAdmin: true } }),
}))
vi.mock('@dominevo/ui-library', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dominevo/ui-library')>()),
  useTrpcClient: () => ({ addons: { list: { query: page.listAddons } } }),
  useLiveEvent: () => undefined,
  useOptionalWidgetRegistry: () => page.registry,
  WidgetSlot: () => <p>Drawn by the addon</p>,
  useDeviceManagerListAll: () => ({ data: [{ id: 103, type: 'energy-system' }] }),
  DeviceValuePicker: (props: {
    fixedTypes?: readonly string[]
    onChange: (picked: { deviceId: number }) => void
  }) => (
    <button
      type="button"
      title={props.fixedTypes?.join()}
      onClick={() => props.onChange({ deviceId: 103 })}
    >
      Pick 103
    </button>
  ),
}))

const entry = (
  addonId: string,
  stableId: string,
  label: string,
  over: Partial<WidgetMetadataEntry> = {},
): WidgetMetadataEntry =>
  listed({ widgetId: `${addonId}/${stableId}`, addonId, stableId, label, ...over })

const NO_CONTEXT = { deviceContext: false, integrationContext: false }
const MOTION = entry('video', 'motion', 'Motion history', {
  description: 'When something moved',
  defaultSize: 'lg',
  allowedSizes: ['md', 'lg'],
  defaultRows: 2,
  requires: { ...NO_CONTEXT, deviceContext: true, deviceTypes: ['camera'] },
})
const NOTES = entry('board', 'notes', 'Notes', { description: 'What was written down' })
const AGENDA = entry('agenda', 'next', 'Next events', { requires: { ...NO_CONTEXT, hostApi: 99 } })

const NAMES = { video: 'Video analysis', board: 'Noticeboard', agenda: 'Agenda' }

interface Saved {
  readonly widgets: readonly DashboardWidget[] | undefined
  readonly placed: readonly GridItem[] | undefined
}

/** The editor on a page with one section, six columns wide. */
async function openEditor(): Promise<() => Promise<Saved>> {
  const port = createFakePort({ caller: 'alice', people: [{ id: 'alice', admin: true }] })
  await port.create({
    title: 'Our home',
    pages: [
      {
        id: 'pagehome',
        title: 'Home',
        sections: [
          { id: 'kitchen1', title: 'Kitchen', widgets: [addonWidget('clock001')] },
          { id: 'hallway1', title: 'Hall', widgets: [] },
        ],
        layouts: {
          desktop: {
            sections: [
              pos('kitchen1', 0, 0, 6, at('clock001', 0, 0, 3, 1)),
              pos('hallway1', 6, 0, 6),
            ],
          },
        },
      },
    ],
  })
  const update = vi.fn<DashboardsPort['update']>(port.update)
  openAt('/dashboard/dash1?edit', { ...port, update })
  await screen.findByRole('button', { name: 'Save' })
  return async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(update).toHaveBeenCalledOnce())
    const [first] = update.mock.lastCall?.[0].content.pages ?? []
    return {
      widgets: first?.sections.flatMap((section) => section.widgets),
      placed: first?.layouts.desktop?.sections.flatMap((section) => section.widgets),
    }
  }
}

const theEntry = (): HTMLElement => screen.getByRole('button', { name: /^From installed addons/ })

async function openList(): Promise<() => Promise<Saved>> {
  const saved = await openEditor()
  fireEvent.click(theEntry())
  return saved
}

const headings = (): readonly (string | null)[] =>
  screen.getAllByRole('heading', { level: 3 }).map((one) => one.textContent)
const search = (): HTMLElement | null => screen.queryByRole('searchbox', { name: 'Search' })

let width = 1300
beforeEach(() => {
  width = 1300
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
    () => new DOMRect(0, 0, width, 94),
  )
  page.registry = registryOf([AGENDA, MOTION, NOTES])
  page.listAddons
    .mockReset()
    .mockResolvedValue(Object.entries(NAMES).map(([id, name]) => ({ manifest: { id, name } })))
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('the entry of the catalogue', () => {
  it('is the last one, and names the addons', async () => {
    await openEditor()
    await waitFor(() => expect(theEntry().textContent).toContain('Noticeboard, Video analysis and'))
    const rows = within(screen.getByRole('complementary')).getAllByRole('listitem')
    expect(rows.at(-1)?.contains(theEntry())).toBe(true)
  })

  it('is there with nothing to list too: the list says why', async () => {
    page.registry = registryOf([])
    await openEditor()
    expect(theEntry().textContent).toContain('Widgets the addons bring')
  })

  it('goes to the list and back', async () => {
    await openList()
    const back = screen.getByRole('button', { name: 'Back' })
    expect(document.activeElement).toBe(back)
    expect(screen.queryByRole('button', { name: /^Create from a room/ })).toBeNull()
    fireEvent.click(back)
    expect(screen.getByRole('button', { name: /^Create from a room/ })).toBeTruthy()
  })
})

describe('the list', () => {
  it('groups by addon, by name, one with nothing to add last', async () => {
    await openList()
    await screen.findByRole('heading', { name: 'Noticeboard' })
    expect(headings()).toEqual(['Noticeboard', 'Video analysis', 'Agenda'])
    const video = screen.getByRole('region', { name: 'Video analysis' })
    expect(within(video).getByRole('button').textContent).toBe(
      'Motion historyWhen something movedLarge',
    )
  })

  it('shows one that needs an update, and does not offer it', async () => {
    await openList()
    const agenda = await screen.findByRole('region', { name: 'Agenda' })
    expect(agenda.textContent).toContain('Needs an update to be shown')
    expect(within(agenda).queryByRole('button')).toBeNull()
    expect(agenda.querySelector('[data-offer-grip]')).toBeNull()
  })

  it('leaves out what is not for a dashboard, and the sign-in page', async () => {
    const newer = { ...NO_CONTEXT, hostApi: 99 }
    page.registry = registryOf([
      NOTES,
      entry('video', 'zones', 'Zone editor', { hosts: ['device-tab'] }),
      entry('video', 'zones2', 'Newer zone editor', { hosts: ['device-tab'], requires: newer }),
      entry('sign', 'in', 'Sign in', { preAuth: true }),
      entry('sign', 'in2', 'Newer sign in', { preAuth: true, requires: newer }),
      entry('broker', 'state', 'Link', { requires: { ...NO_CONTEXT, integrationContext: true } }),
    ])
    await openList()
    await screen.findByRole('heading', { name: 'Noticeboard' })
    expect(headings()).toEqual(['Noticeboard'])
  })

  it('has a search above six widgets', async () => {
    const many = (count: number): WidgetRegistry =>
      registryOf(
        Array.from({ length: count }, (_, i) => entry('board', `note${i}`, `Note ${i}`, {})),
      )
    page.registry = many(6)
    await openList()
    await screen.findByRole('heading', { name: 'Noticeboard' })
    expect(search()).toBeNull()
    cleanup()
    page.registry = many(7)
    await openList()
    await screen.findByRole('heading', { name: 'Noticeboard' })
    const field = search()
    if (!field) throw new Error('no search')
    fireEvent.change(field, { target: { value: 'nOTE 3' } })
    expect(
      within(screen.getByRole('region', { name: 'Noticeboard' })).getAllByRole('button'),
    ).toHaveLength(1)
    fireEvent.change(field, { target: { value: 'swimming pool' } })
    expect(screen.getByText('No results.')).toBeTruthy()
  })

  it('is there without the names of the addons', async () => {
    page.listAddons.mockRejectedValue(new Error('no answer'))
    await openList()
    expect(await screen.findByRole('heading', { name: 'board' })).toBeTruthy()
  })
})

describe('without a list', () => {
  it('says that no addon has any', async () => {
    page.registry = registryOf([])
    await openList()
    expect(await screen.findByText('No installed addon has widgets for dashboards.')).toBeTruthy()
  })

  it('says that it was not read, and reads it again', async () => {
    const reload = vi.fn()
    page.registry = { ...registryOf([], 'failed'), reload }
    await openList()
    expect(screen.getByRole('alert').textContent).toBe('The installed addons could not be read.')
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(reload).toHaveBeenCalledOnce()
  })

  it.each([
    ['the widgets', () => (page.registry = registryOf([], 'pending'))],
    ['the names', () => page.listAddons.mockReturnValue(new Promise(() => undefined))],
  ])('waits for %s without saying there are none', async (_, hold) => {
    hold()
    await openList()
    expect(screen.getByRole('status', { name: /^Loading/ })).toBeTruthy()
    expect(screen.queryByText(/No installed addon/)).toBeNull()
  })
})

describe('adding one', () => {
  it('asks for the device first when it needs one, and fills a narrower section', async () => {
    const saved = await openList()
    fireEvent.click(await screen.findByRole('button', { name: /^Motion history/ }))
    const picker = await screen.findByRole('button', { name: 'Pick 103' })
    expect(picker.title).toBe('camera')
    fireEvent.click(picker)
    const { widgets, placed } = await saved()
    const added = widgets?.find(({ widgetId }) => widgetId === 'video/motion')
    expect(added).toMatchObject({ source: 'addon', devices: [103], config: {} })
    expect(placed?.find(({ id }) => id === added?.id)).toMatchObject({ w: 6, h: 2 })
  })

  it('adds one that needs none at once', async () => {
    const saved = await openList()
    fireEvent.click(await screen.findByRole('button', { name: /^Notes/ }))
    expect(screen.queryByRole('dialog')).toBeNull()
    const { widgets } = await saved()
    expect(widgets?.at(-1)).toMatchObject({ source: 'addon', widgetId: 'board/notes', devices: [] })
  })

  it('from the sheet of a phone too, which closes', async () => {
    width = 390
    const saved = await openEditor()
    fireEvent.click(screen.getByRole('button', { name: 'Add' }))
    const sheet = await screen.findByRole('dialog')
    fireEvent.click(within(sheet).getByRole('button', { name: /^From installed addons/ }))
    expect(within(sheet).getByRole('heading', { level: 2 }).textContent).toBe(
      'From installed addons',
    )
    fireEvent.click(await within(sheet).findByRole('button', { name: /^Notes/ }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect((await saved()).widgets).toHaveLength(2)
  })

  it('is dragged onto the page by its row', async () => {
    const saved = await openList()
    const row = await screen.findByRole('button', { name: /^Notes/ })
    fireEvent.pointerDown(row, { ...mouse, clientX: 1290, clientY: 60 })
    fireEvent.pointerMove(window, { ...mouse, clientX: 1000, clientY: 80 })
    fireEvent.pointerUp(window, { ...mouse, clientX: 1000, clientY: 80 })
    const { widgets, placed } = await saved()
    const added = widgets?.find(({ widgetId }) => widgetId === 'board/notes')
    expect(placed?.find(({ id }) => id === added?.id)).toMatchObject({ x: 0, y: 0, w: 6, h: 1 })
  })
})

it('the card of an energy system dropped on the page has the room it needs', async () => {
  const saved = await openEditor()
  const row = screen.getByRole('button', { name: /^Device card/ })
  fireEvent.pointerDown(row, { ...mouse, clientX: 1290, clientY: 60 })
  fireEvent.pointerMove(window, { ...mouse, clientX: 1000, clientY: 80 })
  fireEvent.pointerUp(window, { ...mouse, clientX: 1000, clientY: 80 })
  fireEvent.click(await screen.findByRole('button', { name: 'Pick 103' }))
  const { widgets, placed } = await saved()
  const added = widgets?.find(({ widgetId }) => widgetId === 'device-card')
  expect(placed?.find(({ id }) => id === added?.id)).toMatchObject({ x: 0, y: 0, w: 6, h: 11 })
})

it('one on the page is resized within the widths of its addon only', async () => {
  page.registry = registryOf([listed({ defaultSize: 'sm', allowedSizes: ['sm'] })])
  const saved = await openEditor()
  const frame = await screen.findByRole('group', { name: 'Clock' })
  const wider = (): boolean => fireEvent.keyDown(frame, { key: 'ArrowRight', shiftKey: true })
  frame.focus()
  fireEvent.keyDown(frame, { key: 'Enter' })
  for (let press = 0; press < 3; press += 1) wider()
  expect((await saved()).placed?.[0]).toMatchObject({ w: 4 })
})
