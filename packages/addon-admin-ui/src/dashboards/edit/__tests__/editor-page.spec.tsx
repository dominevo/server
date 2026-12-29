/** The editor: a draft in the page, which the hub hears of once, when the person saves. */

import { HubNotConnectedError } from '@dominevo/sdk'
import type { TileSections } from '@dominevo/types'
import type { DashboardContent, DashboardWidget } from '@dominevo/types/client'
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { at, pos, widget } from '../../__fixtures__/documents'
import { lampOn } from '../../__fixtures__/tiles'
import { createFakePort, type FakeDashboardsPort } from '../../data/fake-port'
import type { DashboardsPort, DashboardUpdateAnswer } from '../../data/port'
import { DASHBOARDS_NOT_READY } from '../../data/read-errors'
import { mouse } from '../../grid/__tests__/grid-host'
import { openAt } from '../../view/__tests__/view-host'

const hub = vi.hoisted(() => ({
  getTiles: vi.fn(),
  run: vi.fn(),
  listSections: vi.fn(),
  resolveWidgets: vi.fn(),
  user: { id: 'alice', username: 'alice', isAdmin: true },
}))

vi.mock('../../../contexts/auth-context', () => ({ useAuth: () => ({ user: hub.user }) }))
vi.mock('@dominevo/ui-library', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dominevo/ui-library')>()),
  useTrpcClient: () => ({
    deviceTiles: {
      getTiles: { query: hub.getTiles },
      run: { mutate: hub.run },
      listSections: { query: hub.listSections },
      resolveWidgets: { query: hub.resolveWidgets },
    },
  }),
  useLiveEvent: () => undefined,
  // The real one searches the hub; it has specs of its own.
  useDeviceManagerListAll: () => ({ data: [] }),
  useDeviceManagerListAreas: () => ({ isError: false, data: [] }),
  DeviceValuePicker: (props: { onChange: (picked: { deviceId: number }) => void }) => (
    <button type="button" onClick={() => props.onChange({ deviceId: 103 })}>
      Pick 103
    </button>
  ),
}))

const HOME: DashboardContent = {
  title: 'Our home',
  pages: [
    {
      id: 'pagehome',
      title: 'Home',
      sections: [
        { id: 'kitchen1', title: 'Kitchen', widgets: [widget('tile0101', 'device-tile', [101])] },
      ],
      layouts: { desktop: { sections: [pos('kitchen1', 0, 0, 6, at('tile0101', 0, 0, 3, 1))] } },
    },
  ],
}

const ROOMS: TileSections = {
  cameras: [102],
  devices: [101, 103],
  locations: [{ id: 'hall', name: 'Hall', icon: 'door-open', deviceIds: [102, 103] }],
  containers: [],
}

const newPort = (): FakeDashboardsPort =>
  createFakePort({
    caller: 'alice',
    people: [
      { id: 'alice', admin: true },
      { id: 'bob', reach: new Map([[101, { level: 'command', camera: false, chart: false }]]) },
    ],
  })

interface Opened {
  readonly port: DashboardsPort
  readonly update: ReturnType<typeof vi.fn<DashboardsPort['update']>>
  readonly unmount: () => void
}

/** The editor on `HOME`; `answers` stand in for the hub, one for each save. */
async function openEditor(
  ...answers: readonly (() => Promise<DashboardUpdateAnswer>)[]
): Promise<Opened> {
  return openEditorAt('/dashboard/dash1?edit', ...answers)
}

async function openEditorAt(
  path: string,
  ...answers: readonly (() => Promise<DashboardUpdateAnswer>)[]
): Promise<Opened> {
  const hubPort = newPort()
  const made = await hubPort.create(HOME)
  if (made.status !== 'saved') throw new Error(made.code)
  const update = vi.fn<DashboardsPort['update']>(hubPort.update)
  for (const answer of answers) update.mockImplementationOnce(answer)
  const port = { ...hubPort, update }
  const { unmount } = openAt(path, port)
  await screen.findByRole('button', { name: 'Save' })
  return { port, update, unmount }
}

const press = (name: string | RegExp): boolean =>
  fireEvent.click(screen.getByRole('button', { name }))
const address = (): string | null => screen.getByTestId('address').textContent
const tileFrame = async (): Promise<HTMLElement> => screen.findByRole('group', { name: 'Lamp' })
const saveButton = (): HTMLElement => screen.getByRole('button', { name: 'Save' })

/** A change that is easy to see: the lamp twice. */
async function copyLamp(): Promise<void> {
  fireEvent.click(await tileFrame())
  press('Make a copy of Lamp')
  await waitFor(() => expect(screen.getAllByRole('group', { name: 'Lamp' })).toHaveLength(2))
}

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, 1300, 94),
  )
  hub.user = { id: 'alice', username: 'alice', isAdmin: true }
  hub.run.mockReset()
  hub.listSections.mockReset().mockResolvedValue(ROOMS)
  hub.getTiles.mockReset().mockImplementation(async ({ deviceIds }: { deviceIds: number[] }) => ({
    unchanged: false,
    revision: 'r1',
    tiles: deviceIds.map((id) => lampOn(id, id === 101 ? 'Lamp' : `Device ${id}`)),
  }))
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('who may edit', () => {
  it('has the pencil, which opens the editor', async () => {
    const port = newPort()
    await port.create(HOME)
    openAt('/dashboard/dash1', port)
    fireEvent.click(await screen.findByRole('button', { name: 'Edit the dashboard' }))
    expect(await screen.findByRole('button', { name: 'Save' })).toBeTruthy()
    expect(address()).toBe('/dashboard/dash1/pagehome?edit')
  })

  it.each(['Cancel', 'Save'])('leaves one step for the way back after "%s"', async (ending) => {
    const port = newPort()
    await port.create(HOME)
    openAt('/dashboards', port)
    fireEvent.click(await screen.findByRole('link', { name: 'Devices' }))
    press('Browser back')
    fireEvent.click(await screen.findByRole('button', { name: 'Edit the dashboard' }))
    await screen.findByRole('button', { name: 'Save' })
    if (ending === 'Save') await copyLamp()
    press(ending)
    // The view the editor was opened from, not a second one over it.
    await waitFor(() => expect(address()).toBe('/dashboards/dash1'))
  })

  it('who may only look has no pencil, and the address of the editor goes back to the view', async () => {
    const port = newPort()
    await port.create(HOME)
    await port.share({ id: 'dash1', userId: 'bob', level: 'view' })
    hub.user = { id: 'bob', username: 'bob', isAdmin: false }
    openAt('/dashboard/dash1?edit', port.as('bob'))
    await waitFor(() => expect(address()).toBe('/dashboard/dash1'))
    await screen.findByText('Kitchen')
    expect(screen.queryByRole('button', { name: 'Edit the dashboard' })).toBeNull()
  })
})

describe('a selected widget', () => {
  it('has settings, copy and delete in place of its controls', async () => {
    await openEditor()
    const frame = await tileFrame()
    const controls = (): number => frame.querySelectorAll('[inert] button').length
    await waitFor(() => expect(controls()).toBeGreaterThan(0))
    fireEvent.click(frame)
    expect(controls()).toBe(0)
    const names = within(frame)
      .getAllByRole('button')
      .map((one) => one.getAttribute('aria-label'))
    expect(names).toEqual(['Settings of Lamp', 'Make a copy of Lamp', 'Delete Lamp'])
  })

  it('with a style shows its controls while a corner is held', async () => {
    await openEditor()
    const frame = await tileFrame()
    fireEvent.click(frame)
    press('Settings of Lamp')
    fireEvent.click(await screen.findByRole('radio', { name: 'Control' }))
    press('Done')
    fireEvent.pointerDown(frame.querySelector('[data-corner="se"]') ?? frame, mouse)
    fireEvent.pointerMove(window, { ...mouse, clientX: 20 })
    expect(frame.querySelector('[inert] button')).not.toBeNull()
  })

  it('that is not selected keeps its controls, which do not act', async () => {
    await openEditor()
    const frame = await tileFrame()
    await waitFor(() => expect(frame.querySelector('[inert] button')).not.toBeNull())
    // A browser gives an inert button neither the pointer nor the keyboard; this DOM does not know.
    const free = within(frame)
      .getAllByRole('button')
      .filter((one) => one.closest('[inert]') === null)
    expect(free).toEqual([])
  })

  it('takes a new name from its settings, with "Done" and not before', async () => {
    const { update } = await openEditor()
    fireEvent.click(await tileFrame())
    press('Settings of Lamp')
    fireEvent.click(await screen.findByRole('tab', { name: 'Look' }))
    const field = screen.getByRole('textbox', { name: 'Name' })
    fireEvent.change(field, { target: { value: 'Reading lamp' } })
    expect(screen.queryByRole('group', { name: 'Reading lamp' })).toBeNull()
    press('Done')
    expect(await screen.findByRole('group', { name: 'Reading lamp' })).toBeTruthy()
    press('Save')
    await waitFor(() => expect(update).toHaveBeenCalledOnce())
    expect(update.mock.lastCall?.[0].content.pages[0]?.sections[0]?.widgets[0]?.config).toEqual({
      title: 'Reading lamp',
    })
  })
})

describe('saving', () => {
  it('sends nothing before "Save", then the whole draft once, and goes back to the view', async () => {
    const { update } = await openEditor()
    expect(saveButton()).toHaveProperty('disabled', true)
    await copyLamp()
    expect(update).not.toHaveBeenCalled()
    press('Save')
    await waitFor(() => expect(address()).toBe('/dashboard/dash1/pagehome'))
    expect(update).toHaveBeenCalledOnce()
    expect(update.mock.lastCall?.[0].content.pages[0]?.sections[0]?.widgets).toHaveLength(2)
  })

  const refusals = [
    ['device-not-visible', /not available to you: Lamp\./],
    ['device-not-allowed', /not allowed to use these devices: Lamp\./],
  ] as const
  it.each(refusals)('%s names the devices and keeps the draft', async (code, said) => {
    await openEditor(async () => ({ status: 'refused', code, deviceIds: [101] }))
    await copyLamp()
    press('Save')
    expect(await screen.findByText(said)).toBeTruthy()
    expect(screen.getAllByRole('group', { name: 'Lamp' })).toHaveLength(2)
  })

  const answered = (code: string): Error =>
    Object.assign(new Error('the disk is full'), { data: { code } })
  it.each<readonly [string, () => Promise<DashboardUpdateAnswer>, RegExp]>([
    [
      'no right to edit any more',
      async () => ({ status: 'refused', code: 'not-allowed' }),
      /can no longer edit this dashboard/,
    ],
    ['a dashboard that is gone', async () => ({ status: 'not-found' }), /was deleted, or is no/],
    [
      'a hub that is away',
      () => Promise.reject(new HubNotConnectedError()),
      /nothing was sent\. Your changes are here/,
    ],
    ['no answer', () => Promise.reject(new Error('gone')), /did not answer\. Your changes are/],
    ['no dashboards for the role', () => Promise.reject(answered('FORBIDDEN')), /Your role does/],
    ['an error', () => Promise.reject(answered('INTERNAL')), /with an error: the disk is full/],
  ])('%s has words of its own, and the draft stays', async (_what, answer, said) => {
    await openEditor(answer)
    await copyLamp()
    press('Save')
    expect(await screen.findByText(said)).toBeTruthy()
    expect(screen.getAllByRole('group', { name: 'Lamp' })).toHaveLength(2)
    expect(saveButton()).toHaveProperty('disabled', false)
  })

  it('an invalid document is told in the words of the hub', async () => {
    const message = 'the dashboard has more keys than one can hold'
    await openEditor(async () => ({ status: 'refused', code: 'invalid', message }))
    await copyLamp()
    press('Save')
    expect(await screen.findByText(`The hub refused the dashboard: ${message}`)).toBeTruthy()
  })

  it('a hub not ready is asked again only by the person', async () => {
    const notReady = Object.assign(new Error('no'), {
      data: { i18n: { code: DASHBOARDS_NOT_READY } },
    })
    const { update } = await openEditor(() => Promise.reject(notReady))
    await copyLamp()
    press('Save')
    expect(await screen.findByText(/still getting its devices ready/)).toBeTruthy()
    vi.useFakeTimers()
    await act(() => vi.advanceTimersByTimeAsync(60_000))
    vi.useRealTimers()
    expect(update).toHaveBeenCalledOnce()
    press('Save')
    await waitFor(() => expect(address()).toBe('/dashboard/dash1/pagehome'))
    expect(update).toHaveBeenCalledTimes(2)
  })
})

describe('a conflict', () => {
  async function conflicted(): Promise<Opened> {
    const opened = await openEditor()
    await copyLamp()
    const theirs = { ...HOME, title: 'Their home' }
    await newerSave(opened.port, theirs)
    press('Save')
    await screen.findByText('Somebody else changed this dashboard')
    expect(screen.getAllByRole('group', { name: 'Lamp' })).toHaveLength(2)
    return opened
  }
  /** Not through the spy: it is another person's save. */
  async function newerSave(port: DashboardsPort, content: DashboardContent): Promise<void> {
    const update = vi.mocked(port.update).getMockImplementation()
    await update?.({ id: 'dash1', baseRevision: 1, content })
  }

  it('can be settled with mine, saved over theirs at once', async () => {
    const { port } = await conflicted()
    press('Keep mine')
    await waitFor(() => expect(address()).toBe('/dashboard/dash1/pagehome'))
    const read = await port.get('dash1')
    expect(read.status === 'ok' && read.dashboard.content.title).toBe('Our home')
  })

  it('or with theirs, after a question', async () => {
    await conflicted()
    press('Take the other version')
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Take the other version' }))
    expect(await screen.findByText('Edit “Their home”')).toBeTruthy()
    expect(screen.getAllByRole('group', { name: 'Lamp' })).toHaveLength(1)
    expect(saveButton()).toHaveProperty('disabled', true)
  })
})

describe('leaving', () => {
  it('without changes goes at once', async () => {
    await openEditor()
    press('Cancel')
    await waitFor(() => expect(address()).toBe('/dashboard/dash1/pagehome'))
  })

  it('with changes asks, by "Cancel" and by any link, and stays if told so', async () => {
    await openEditor()
    await copyLamp()
    press('Cancel')
    fireEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Keep editing' }),
    )
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    fireEvent.click(screen.getByRole('link', { name: 'Devices' }))
    const dialog = await screen.findByRole('dialog')
    expect(address()).toContain('?edit')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Leave' }))
    expect(await screen.findByText('Elsewhere')).toBeTruthy()
  })

  it('during a save says it goes on, and it does', async () => {
    let answer: () => void = () => undefined
    const { port, update } = await openEditor()
    const store = update.getMockImplementation()
    update.mockImplementationOnce(async (input) => {
      await new Promise<void>((resolve) => {
        answer = resolve
      })
      if (!store) throw new Error('no port')
      return store(input)
    })
    await copyLamp()
    press('Save')
    fireEvent.click(screen.getByRole('link', { name: 'Devices' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('The dashboard is being saved')).toBeTruthy()
    expect(within(dialog).queryByText('The changes you made are lost.')).toBeNull()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Leave' }))
    expect(await screen.findByText('Elsewhere')).toBeTruthy()
    answer()
    await waitFor(async () => {
      const read = await port.get('dash1')
      expect(
        read.status === 'ok' && read.dashboard.content.pages[0]?.sections[0]?.widgets,
      ).toHaveLength(2)
    })
  })

  it('asks again when the save fails while the question is open: now the changes are lost', async () => {
    let fail: () => void = () => undefined
    await openEditor(
      () =>
        new Promise((resolve) => {
          fail = () => resolve({ status: 'refused', code: 'invalid', message: 'too many keys' })
        }),
    )
    await copyLamp()
    press('Save')
    press('Cancel')
    const saving = await screen.findByRole('dialog')
    fail()
    await screen.findByText(/too many keys/)
    fireEvent.click(within(saving).getByRole('button', { name: 'Leave' }))
    expect(await screen.findByText('The changes you made are lost.')).toBeTruthy()
    expect(address()).toContain('?edit')
  })

  it('by closing the tab warns only when there is something to lose', async () => {
    await openEditor()
    const closing = (): boolean => {
      const event = new Event('beforeunload', { cancelable: true })
      window.dispatchEvent(event)
      return event.defaultPrevented
    }
    expect(closing()).toBe(false)
    await copyLamp()
    expect(closing()).toBe(true)
  })
})

describe('the menu of the admin layout', () => {
  const INSIDE = '/dashboards/dash1?edit'
  const menu = (): string | null => screen.getByTestId('menu').textContent

  it('is folded by the pencil and opens again with "Cancel"', async () => {
    const port = newPort()
    await port.create(HOME)
    openAt('/dashboards/dash1', port)
    const pencil = await screen.findByRole('button', { name: 'Edit the dashboard' })
    expect(menu()).toBe('open')
    fireEvent.click(pencil)
    await screen.findByRole('button', { name: 'Save' })
    expect(menu()).toBe('folded')
    press('Cancel')
    await screen.findByRole('button', { name: 'Edit the dashboard' })
    expect(menu()).toBe('open')
  })

  it('opens again after "Save"', async () => {
    await openEditorAt(INSIDE)
    await copyLamp()
    expect(menu()).toBe('folded')
    press('Save')
    await screen.findByRole('button', { name: 'Edit the dashboard' })
    expect(menu()).toBe('open')
  })

  it('opens again on another page', async () => {
    await openEditorAt(INSIDE)
    expect(menu()).toBe('folded')
    fireEvent.click(screen.getByRole('link', { name: 'Devices' }))
    await screen.findByText('Elsewhere')
    expect(menu()).toBe('open')
  })

  it('opens again with the back button of the browser', async () => {
    const port = newPort()
    await port.create(HOME)
    openAt('/dashboards/dash1', port)
    fireEvent.click(await screen.findByRole('button', { name: 'Edit the dashboard' }))
    await screen.findByRole('button', { name: 'Save' })
    expect(menu()).toBe('folded')
    press('Browser back')
    await screen.findByRole('button', { name: 'Edit the dashboard' })
    expect(menu()).toBe('open')
  })

  it('is given back when the page goes without leaving the editor', async () => {
    const { unmount, port } = await openEditorAt(INSIDE)
    expect(menu()).toBe('folded')
    unmount()
    openAt('/dashboards/dash1', port)
    await screen.findByRole('button', { name: 'Edit the dashboard' })
    expect(menu()).toBe('open')
  })

  it('is not concerned by a dashboard that has the whole window', async () => {
    await openEditor()
    expect(menu()).toBe('open')
  })
})

describe('the size the editor opens on', () => {
  const DASHBOARD_NAME = 'Name and icon of the dashboard'
  const OPEN_MENU_PX = 224
  const FOLDED_MENU_PX = 48
  /** The page beside the menu, in a window of this width. */
  function windowOf(width: number): void {
    vi.mocked(HTMLElement.prototype.getBoundingClientRect).mockImplementation(() => {
      const folded = screen.queryByTestId('menu')?.textContent === 'folded'
      return new DOMRect(0, 0, width - (folded ? FOLDED_MENU_PX : OPEN_MENU_PX), 94)
    })
  }
  const observers = new Set<() => void>()
  class Observer implements ResizeObserver {
    readonly measure: () => void
    constructor(callback: ResizeObserverCallback) {
      this.measure = () => callback([], this)
    }
    observe(): void {
      observers.add(this.measure)
    }
    unobserve(): void {
      observers.delete(this.measure)
    }
    disconnect(): void {
      observers.delete(this.measure)
    }
  }
  const resized = (): void => act(() => observers.forEach((measure) => measure()))
  const shown = (): string | null => screen.getByRole('radio', { checked: true }).textContent

  beforeEach(() => vi.stubGlobal('ResizeObserver', Observer))
  afterEach(() => {
    vi.unstubAllGlobals()
    observers.clear()
  })

  const pressAndMeasure = (name: string): void => {
    press(name)
    resized()
  }
  async function openWithPencil(width: number): Promise<void> {
    windowOf(width)
    const port = newPort()
    await port.create(HOME)
    openAt('/dashboards/dash1', port)
    fireEvent.click(await screen.findByRole('button', { name: 'Edit the dashboard' }))
    await screen.findByRole('button', { name: 'Save' })
    resized()
  }

  it.each([
    [820, 'Phone'],
    [1280, 'Tablet'],
    [1366, 'Tablet'],
    [1440, 'Computer'],
  ])('is the one the person was looking at, in a window of %i px', async (width, size) => {
    await openWithPencil(width)
    expect(shown()).toBe(size)
  })

  it('stays when the arrow of the menu makes the page wider or narrower', async () => {
    await openWithPencil(1366)
    pressAndMeasure('Menu arrow')
    expect(shown()).toBe('Tablet')
    pressAndMeasure('Menu arrow')
    expect(shown()).toBe('Tablet')
    fireEvent.click(screen.getByRole('radio', { name: 'Computer' }))
    pressAndMeasure('Menu arrow')
    expect(shown()).toBe('Computer')
  })

  it('stays the chosen one after the page was too narrow for the switch', async () => {
    await openWithPencil(820)
    fireEvent.click(screen.getByRole('radio', { name: 'Tablet' }))
    pressAndMeasure('Menu arrow')
    // A page of 596 px has the header of a phone; the layout being edited is still the tablet one.
    expect(screen.getByRole('button', { name: 'Drag a tile here' })).toBeTruthy()
    pressAndMeasure('Menu arrow')
    expect(shown()).toBe('Tablet')
  })

  /** The tablet size opened on a page that then gets as narrow as a phone. */
  async function openTabletSizeOnNarrowPage(): Promise<void> {
    await openWithPencil(820)
    fireEvent.click(screen.getByRole('radio', { name: 'Tablet' }))
    pressAndMeasure('Menu arrow')
  }
  const chosen = (): string | null =>
    screen.getByRole('radio', { checked: true }).getAttribute('aria-label')

  it('can be changed on a narrow page to the phone and back, with the focus kept', async () => {
    await openTabletSizeOnNarrowPage()
    expect(chosen()).toBe('Tablet')
    screen.getByRole('radio', { name: 'Tablet' }).focus()
    fireEvent.keyDown(screen.getByRole('radiogroup'), { key: 'ArrowLeft' })
    expect(screen.queryByRole('button', { name: 'Drag a tile here' })).toBeNull()
    expect(chosen()).toBe('Phone')
    expect(document.activeElement).toBe(screen.getByRole('radio', { name: 'Phone' }))
    fireEvent.keyDown(screen.getByRole('radiogroup'), { key: 'ArrowRight' })
    expect(chosen()).toBe('Tablet')
  })

  it('takes no place from the title on a narrow page that only had the phone size', async () => {
    await openWithPencil(820)
    pressAndMeasure('Menu arrow')
    expect(screen.queryByRole('radio')).toBeNull()
    expect(screen.getByRole('heading', { name: 'Edit' })).toBeTruthy()
    press('Page Home: actions')
    await screen.findByRole('button', { name: 'Delete the page' })
    expect(screen.queryByRole('button', { name: DASHBOARD_NAME })).toBeNull()
  })

  it('leaves a way to name the dashboard where the switch has the place of the title', async () => {
    await openTabletSizeOnNarrowPage()
    expect(screen.queryByRole('heading', { name: 'Edit' })).toBeNull()
    press('Page Home: actions')
    fireEvent.click(await screen.findByRole('button', { name: DASHBOARD_NAME }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByRole('textbox')).toHaveProperty('value', 'Our home')
  })
})

describe('adding', () => {
  it('a device goes in the last section and is selected', async () => {
    const { update } = await openEditor()
    await tileFrame()
    press(/^Device ?Lights/)
    fireEvent.click(await screen.findByRole('button', { name: 'Pick 103' }))
    // Nothing is on the page before it was seen as it will be.
    const dialog = await screen.findByRole('dialog', { name: 'Device 103' })
    expect(screen.queryByRole('button', { name: 'Delete Device 103' })).toBeNull()
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Add' }))
    expect(await screen.findByRole('button', { name: 'Delete Device 103' })).toBeTruthy()
    // What was already read stays on the screen while the new one is read.
    expect(screen.getByRole('group', { name: 'Lamp' })).toBeTruthy()
    expect(update).not.toHaveBeenCalled()
  })

  it('without saying where goes in the section the person is looking at', async () => {
    const tall: DashboardContent = {
      ...HOME,
      pages: HOME.pages.map((page) => ({
        ...page,
        sections: [...page.sections, { id: 'hallway1', title: 'Hall', widgets: [] }],
        layouts: {
          desktop: {
            sections: [
              pos('kitchen1', 0, 0, 12, at('tile0101', 0, 0, 3, 12)),
              pos('hallway1', 0, 12, 12),
            ],
          },
        },
      })),
    }
    const port = newPort()
    await port.create(tall)
    openAt('/dashboard/dash1?edit', port)
    fireEvent.click(await screen.findByRole('button', { name: /^Device ?Lights/ }))
    fireEvent.click(await screen.findByRole('button', { name: 'Pick 103' }))
    const dialog = await screen.findByRole('dialog', { name: 'Device 103' })
    fireEvent.click(within(dialog).getByRole('radio', { name: 'Simple' }))
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add' }))
    await screen.findByRole('button', { name: 'Delete Device 103' })
    press('Save')
    await waitFor(() => expect(address()).toBe('/dashboard/dash1/pagehome'))
    const read = await port.get('dash1')
    const page = read.status === 'ok' ? read.dashboard.content.pages[0] : undefined
    expect(page?.sections.map(({ widgets }) => widgets.length)).toEqual([2, 0])
    // It has the style and the size it was shown with.
    const added = page?.sections[0]?.widgets[1]
    expect(added).toMatchObject({ widgetId: 'device-tile', look: { style: 'simple' } })
    const item = page?.layouts.desktop?.sections[0]?.widgets.find(({ id }) => id === added?.id)
    expect(item).toMatchObject({ w: 2, h: 1 })
  })

  it('a room becomes a section with a widget for each device', async () => {
    await openEditor()
    press(/^Create from a room/)
    fireEvent.click(await screen.findByRole('button', { name: /^Hall/ }))
    expect(await screen.findByRole('heading', { name: 'Hall' })).toBeTruthy()
    expect(await screen.findByRole('group', { name: 'Device 103' })).toBeTruthy()
    expect(screen.getAllByRole('group')).toHaveLength(3)
  })

  it('the lights of a room ask only which room, and keep its id alone', async () => {
    const { port } = await openEditor()
    press(/^Lights of a room/)
    fireEvent.click(await screen.findByRole('button', { name: /^Hall/ }))
    expect(await screen.findByText('Lights, Hall')).toBeTruthy()
    press('Save')
    await waitFor(() => expect(address()).toBe('/dashboard/dash1/pagehome'))
    const read = await port.get('dash1')
    const widgets =
      read.status === 'ok' ? read.dashboard.content.pages[0]?.sections[0]?.widgets : undefined
    expect(widgets?.at(-1)).toMatchObject({
      widgetId: 'room-lights',
      devices: [],
      config: { roomId: 'hall' },
      look: { style: 'control' },
    })
  })

  it('a camera is on the page with its picture from the start', async () => {
    const { port } = await openEditor()
    press(/^Camera/)
    fireEvent.click(await screen.findByRole('button', { name: 'Pick 103' }))
    await screen.findByRole('button', { name: /^Delete .*103/ })
    press('Save')
    await waitFor(() => expect(address()).toBe('/dashboard/dash1/pagehome'))
    const read = await port.get('dash1')
    const widgets =
      read.status === 'ok' ? read.dashboard.content.pages[0]?.sections[0]?.widgets : undefined
    expect(widgets?.at(-1)).toMatchObject({
      widgetId: 'camera',
      devices: [103],
      look: { style: 'image' },
    })
  })

  it('what is of no device is added at once', async () => {
    await openEditor()
    press(/^Note/)
    expect(await screen.findByText('Nothing written yet')).toBeTruthy()
    expect(screen.getByRole('group', { name: 'Note' })).toBeTruthy()
  })

  /** The entries from before a device had styles: each is one of them now. */
  const REPLACED = [
    /^Chart/,
    /^Large reading/,
    /^Battery/,
    /^Music and TV/,
    /^Device card/,
    /^Scene or automation/,
  ]
  const expectOneEntry = (): void => {
    expect(screen.getByRole('button', { name: /^Device ?Lights/ })).toBeTruthy()
    for (const name of REPLACED) expect(screen.queryByRole('button', { name })).toBeNull()
  }

  it('a person finds one entry for a device, whoever they are', async () => {
    await openEditor()
    expectOneEntry()
    cleanup()
    const port = newPort()
    await port.create(HOME)
    await port.share({ id: 'dash1', userId: 'bob', level: 'edit' })
    hub.user = { id: 'bob', username: 'bob', isAdmin: false }
    openAt('/dashboard/dash1?edit', port.as('bob'))
    await screen.findByRole('button', { name: /^Camera/ })
    expectOneEntry()
    // What the hub does give to administrators only stays with them.
    expect(screen.queryByRole('button', { name: /^Computed value/ })).toBeNull()
  })
})

describe('pages', () => {
  it('a new one is shown, and the last one left cannot be deleted', async () => {
    await openEditor()
    press('New page')
    const dialog = await screen.findByRole('dialog')
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'Garden' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add' }))
    const garden = await screen.findByRole('button', { name: 'Garden' })
    expect(garden.getAttribute('aria-current')).toBe('page')
    press('Page Garden: actions')
    fireEvent.click(await screen.findByRole('button', { name: 'Delete the page' }))
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Garden' })).toBeNull())
    press('Page Home: actions')
    expect(await screen.findByRole('button', { name: 'Delete the page' })).toHaveProperty(
      'disabled',
      true,
    )
  })
})

describe('a widget with a rule', () => {
  const lampWith = (visible: DashboardWidget['visible']): DashboardContent => {
    const [page] = HOME.pages
    if (!page) throw new Error('no page')
    const lamp = { ...widget('tile0101', 'device-tile', [101]), visible }
    const sections = [{ id: 'kitchen1', title: 'Kitchen', widgets: [lamp] }]
    return { ...HOME, pages: [{ ...page, sections }] }
  }

  async function openWith(visible: DashboardWidget['visible']): Promise<void> {
    const people = [
      { id: 'alice', admin: true },
      { id: 'bob', name: 'Bob' },
    ]
    const port = createFakePort({ caller: 'alice', people, judge: () => 'hidden' })
    const made = await port.create(lampWith(visible))
    if (made.status !== 'saved') throw new Error(made.code)
    openAt('/dashboard/dash1?edit', port)
    await tileFrame()
  }

  it.each<readonly [string, DashboardWidget['visible'], string]>([
    ['another screen', { screens: ['phone'] }, 'Not on computers'],
    ['other people', { people: { mode: 'only', userIds: ['bob'] } }, 'Only for: Bob'],
    ['everybody but me', { people: { mode: 'except', userIds: ['alice'] } }, 'Not for you'],
    [
      'a state that is not so',
      {
        when: {
          kind: 'device-is',
          deviceId: 101,
          cap: 'switch',
          fieldPath: 'on',
          operator: 'eq',
          value: false,
        },
      },
      'Lamp · On',
    ],
    ['the clock', { when: { kind: 'time-is', days: ['mon'] } }, 'Condition not true'],
  ])('is drawn when it hides for %s, and says why', async (_why, visible, says) => {
    await openWith(visible)
    expect(await screen.findByText(says)).toBeTruthy()
    expect(screen.getByRole('group', { name: 'Lamp' })).toBeTruthy()
  })

  it('that shows it only says that it has one', async () => {
    await openWith({ screens: ['desktop'] })
    expect(await screen.findByRole('img', { name: 'Shows by a rule' })).toBeTruthy()
  })
})

describe('an automatic list', () => {
  it('is set before it is on the page, and is not there when it is called off', async () => {
    hub.resolveWidgets.mockResolvedValue({
      unchanged: false,
      revision: 'r',
      widgets: [],
      watch: [],
    })
    const { update } = await openEditor()
    press(/^Automatic list/)
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('group', { name: 'Lights on' })).toBeNull()
    press(/^Automatic list/)
    press('Done')
    expect(await screen.findByRole('group', { name: 'Lights on' })).toBeTruthy()
    press('Save')
    await waitFor(() => expect(update).toHaveBeenCalledOnce())
    const widgets = update.mock.lastCall?.[0].content.pages[0]?.sections[0]?.widgets
    expect(widgets?.[1]).toMatchObject({
      widgetId: 'auto-list',
      devices: [],
      config: { rule: { kind: 'light', test: 'active' } },
    })
  })
})
