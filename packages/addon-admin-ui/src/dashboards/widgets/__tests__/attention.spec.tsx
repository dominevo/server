/** What needs a hand, on the web: what each size draws, the whole list, and marking as replaced. */
import { ConfirmDialogProvider } from '@dominevo/ui-library'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { render } from '../../__fixtures__/in-host'
import '../../../i18n'
import { widget } from '../../__fixtures__/documents'
import { type PageTiles, PageTilesContext } from '../../data/page-tiles'
import { forgetSent, markSent, REPLACE_CONFIRM_MS } from '../../data/sent-rows'
import { WidgetTapsContext } from '../Tap'
import { WidgetCell } from '../WidgetCell'

const hub = vi.hoisted(() => ({ attention: vi.fn(), reset: vi.fn() }))
vi.mock('@dominevo/ui-library', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dominevo/ui-library')>()),
  useTrpcClient: () => ({
    deviceTiles: { getDeviceAttention: { query: hub.attention } },
    consumables: { reset: { mutate: hub.reset } },
  }),
  useLiveEvent: () => undefined,
}))
vi.mock('../../../contexts/auth-context', () => ({
  useAuth: () => ({ user: { id: 'ann', username: 'ann', isAdmin: true } }),
}))

const battery = (deviceId: number, name: string, value: number) => ({
  deviceId,
  name,
  place: null,
  item: null,
  word: 'low',
  level: { value, unit: '%' },
  since: null,
})
const filter = (resettable?: boolean) => ({
  deviceId: 9,
  name: 'Vacuum',
  place: 'Hall',
  item: { key: 'filter', name: 'Air filter', ...(resettable !== undefined && { resettable }) },
  word: 'low',
  level: { value: 3, unit: '%' },
  since: null,
})
const family = (rows: readonly unknown[], unread = 0) => ({
  state: 'read',
  threshold: 20,
  total: rows.length,
  unread,
  rows,
})
const NONE = { batteries: null, consumables: null, offline: null }
const SEVEN = [4, 9, 12, 14, 17, 18, 19].map((value, i) => battery(i + 1, `Sensor ${i + 1}`, value))
const answer = (families: object) => ({ checkedAt: 1, freshUntil: 2, families })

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

function draw(config: Record<string, unknown>, size: { w: number; h: number }) {
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={queries}>
      <MemoryRouter>
        <ConfirmDialogProvider>
          <PageTilesContext.Provider value={PAGE}>
            <WidgetTapsContext.Provider
              value={{ pageTitle: () => undefined, openPage: nothing, openDevice }}
            >
              <WidgetCell widget={widget('attention1', 'attention', [], config)} size={size} />
            </WidgetTapsContext.Provider>
          </PageTilesContext.Provider>
        </ConfirmDialogProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return queries
}

const button = (name: RegExp) => screen.findByRole('button', { name })
const opened = (saying: RegExp): HTMLElement | undefined =>
  [...document.querySelectorAll<HTMLElement>('dialog[open]')].find((one) =>
    saying.test(one.textContent ?? ''),
  )
async function shown(saying: RegExp): Promise<HTMLElement> {
  await waitFor(() => expect(opened(saying)).toBeDefined())
  const found = opened(saying)
  if (found === undefined) throw new Error('no dialog')
  return found
}
/** The tile itself: its list is in the document too, closed, with the same words. */
function face(): HTMLElement {
  const drawn = document.querySelector('dialog')?.previousElementSibling
  if (!(drawn instanceof HTMLElement)) throw new Error('no tile')
  return drawn
}
async function openList(title: RegExp): Promise<HTMLElement> {
  fireEvent.click(await button(title))
  return shown(/./)
}
const question = (): Promise<HTMLElement> => shown(/Mark Air filter as replaced\?/)

/** jsdom implements neither `showModal()` nor `close()` of a `<dialog>`. */
beforeAll(() => {
  if (!HTMLDialogElement.prototype.showModal) {
    HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
      this.open = true
    }
  }
  if (!HTMLDialogElement.prototype.close) {
    HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
      this.open = false
    }
  }
})

beforeEach(() => {
  forgetSent()
  openDevice.mockReset()
  hub.reset.mockReset().mockResolvedValue({ success: true })
  hub.attention.mockReset()
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('the widget of what needs a hand', () => {
  it('draws the rows that fit under the title, and the whole list behind the title', async () => {
    hub.attention.mockResolvedValue(answer({ ...NONE, batteries: family(SEVEN) }))
    draw({ show: 'batteries' }, { w: 2, h: 2 })

    expect(await button(/^Sensor 1/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^Sensor 5/ })).not.toBeNull()
    expect(screen.queryByRole('button', { name: /^Sensor 6/ })).toBeNull()

    const whole = await openList(/^Batteries, 7/)
    expect(within(whole).getByRole('button', { name: /^Sensor 7/ })).toBeTruthy()
  })

  it('opens the device of the row that was pressed', async () => {
    hub.attention.mockResolvedValue(answer({ ...NONE, batteries: family(SEVEN) }))
    draw({ show: 'batteries' }, { w: 2, h: 2 })

    fireEvent.click(await button(/^Sensor 2/))
    expect(openDevice).toHaveBeenCalledWith(2)
  })

  it('asks the hub at the threshold the widget was given, for its family alone', async () => {
    hub.attention.mockResolvedValue(answer({ ...NONE, batteries: family([]) }))
    draw({ show: 'batteries', batteryPercent: 35 }, { w: 2, h: 2 })

    await within(face()).findByText('All fine')
    expect(hub.attention.mock.calls[0]?.[0]).toMatchObject({
      families: ['batteries'],
      batteryPercent: 35,
    })
  })

  it('says a read that failed was not read: a dash, never a zero and never "all fine"', async () => {
    hub.attention.mockRejectedValue(new Error('away'))
    draw({ show: 'batteries' }, { w: 2, h: 2 })

    expect(await button(/^Batteries, –/)).toBeTruthy()
    expect(await within(face()).findByText('Not read')).toBeTruthy()
    expect(within(face()).queryByText('0')).toBeNull()
    expect(within(face()).queryByText('All fine')).toBeNull()
  })

  it.each([
    ['en-GB', /^Not read since \d\d:\d\d$/],
    ['en-US', /^Not read since \d\d:\d\d\s(AM|PM)$/],
  ])('says since when it was not read, in the clock of the person (%s)', async (locale, words) => {
    vi.spyOn(navigator, 'language', 'get').mockReturnValue(locale)
    hub.attention
      .mockResolvedValueOnce(answer({ ...NONE, batteries: family(SEVEN) }))
      .mockRejectedValue(new Error('away'))
    const queries = draw({ show: 'batteries' }, { w: 2, h: 2 })
    expect(await button(/^Batteries, 7/)).toBeTruthy()

    await queries.refetchQueries()

    expect(await within(face()).findByText(words)).toBeTruthy()
    expect(await button(/^Batteries, –/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^Sensor 1/ })).toBeNull()
  })

  it('says a family the hub did not read was not read, beside one it did', async () => {
    hub.attention.mockResolvedValue(
      answer({
        batteries: { state: 'unread' },
        consumables: family([filter()]),
        offline: family([]),
      }),
    )
    draw({ show: 'all' }, { w: 4, h: 4 })

    expect(await button(/^Batteries, –/)).toBeTruthy()
    expect(await button(/^Consumables, 1/)).toBeTruthy()
  })

  describe('marking a consumable as replaced', () => {
    const CHECK = /^Mark Air filter as replaced$/

    it('is offered only where the hub says the item can be reset', async () => {
      hub.attention.mockResolvedValue(answer({ ...NONE, consumables: family([filter(false)]) }))
      draw({ show: 'consumables' }, { w: 4, h: 2 })

      await button(/^Air filter/)
      expect(screen.queryByRole('button', { name: CHECK })).toBeNull()
      const whole = await openList(/^Consumables, 1/)
      expect(within(whole).queryByRole('button', { name: CHECK })).toBeNull()
    })

    it('is in the full-width tile of one column, not in a tight one, and in the list of both', async () => {
      hub.attention.mockResolvedValue(answer({ ...NONE, consumables: family([filter(true)]) }))
      draw({ show: 'consumables' }, { w: 4, h: 2 })
      expect(await button(CHECK)).toBeTruthy()
      cleanup()

      draw({ show: 'consumables' }, { w: 2, h: 2 })
      await button(/^Air filter/)
      expect(screen.queryByRole('button', { name: CHECK })).toBeNull()
      const whole = await openList(/^Consumables, 1/)
      expect(within(whole).getByRole('button', { name: CHECK })).toBeTruthy()
    })

    it('asks first, naming the item and the device, and sends nothing on a no', async () => {
      hub.attention.mockResolvedValue(answer({ ...NONE, consumables: family([filter(true)]) }))
      draw({ show: 'consumables' }, { w: 4, h: 2 })

      fireEvent.click(await button(CHECK))
      const asked = await question()
      expect(asked.textContent).toContain('Mark Air filter as replaced?')
      expect(asked.textContent).toContain('Vacuum')
      fireEvent.click(within(asked).getByRole('button', { name: 'Cancel' }))

      await waitFor(() => expect(opened(/as replaced\?/)).toBeUndefined())
      expect(hub.reset).not.toHaveBeenCalled()
      expect(screen.getByRole('button', { name: CHECK })).toBeTruthy()
    })

    it('says "sent" after the yes of the hub, until the device reports the new level', async () => {
      hub.attention.mockResolvedValue(answer({ ...NONE, consumables: family([filter(true)]) }))
      draw({ show: 'consumables' }, { w: 4, h: 2 })

      fireEvent.click(await button(CHECK))
      const asked = await question()
      fireEvent.click(within(asked).getByRole('button', { name: 'Mark as replaced' }))

      await waitFor(() => expect(opened(/as replaced\?/)).toBeUndefined())
      expect(hub.reset).toHaveBeenCalledTimes(1)
      expect(hub.reset.mock.calls[0]?.[0]).toEqual({ deviceId: 9, key: 'filter' })
      // The row stays, with the word in place of the level and nothing left to press twice.
      expect(await button(/^Air filter, sent/)).toBeTruthy()
      expect(screen.queryByRole('button', { name: CHECK })).toBeNull()
    })

    it('is not marked by the same device number of another hub', async () => {
      markSent('https://other.test', 'consumables:9:filter', Date.now())
      hub.attention.mockResolvedValue(answer({ ...NONE, consumables: family([filter(true)]) }))
      draw({ show: 'consumables' }, { w: 4, h: 2 })

      expect(await button(CHECK)).toBeTruthy()
      expect(screen.queryByRole('button', { name: /^Air filter, sent/ })).toBeNull()
    })

    it('goes back to its value when the device did not report in time, says so, and asks again', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
      hub.attention.mockResolvedValue(answer({ ...NONE, consumables: family([filter(true)]) }))
      draw({ show: 'consumables' }, { w: 4, h: 2 })
      fireEvent.click(await button(CHECK))
      fireEvent.click(within(await question()).getByRole('button', { name: 'Mark as replaced' }))
      expect(await button(/^Air filter, sent/)).toBeTruthy()

      await act(() => vi.advanceTimersByTimeAsync(REPLACE_CONFIRM_MS - 1_000))
      expect(screen.queryByRole('button', { name: /^Air filter, sent/ })).not.toBeNull()
      await act(() => vi.advanceTimersByTimeAsync(1_000))

      expect(
        await within(face()).findByText('Air filter, Vacuum: replacement not confirmed'),
      ).toBeTruthy()
      expect(screen.queryByRole('button', { name: /^Air filter, sent/ })).toBeNull()
      expect(await button(/^Air filter, 3%/)).toBeTruthy()

      // The same question first, and the hub is asked again.
      fireEvent.click(await button(CHECK))
      fireEvent.click(within(await question()).getByRole('button', { name: 'Mark as replaced' }))
      expect(await button(/^Air filter, sent/)).toBeTruthy()
      expect(hub.reset).toHaveBeenCalledTimes(2)
      expect(within(face()).queryByText(/not confirmed/)).toBeNull()
    })

    it('keeps the row as it was when the hub does not confirm, and says so in the question', async () => {
      hub.attention.mockResolvedValue(answer({ ...NONE, consumables: family([filter(true)]) }))
      hub.reset.mockRejectedValue(new Error('refused'))
      draw({ show: 'consumables' }, { w: 4, h: 2 })

      fireEvent.click(await button(CHECK))
      const asked = await question()
      fireEvent.click(within(asked).getByRole('button', { name: 'Mark as replaced' }))

      await waitFor(() => expect(hub.reset).toHaveBeenCalledTimes(1))
      expect(await within(asked).findByRole('alert')).toBeTruthy()
      expect(screen.queryByRole('button', { name: /^Air filter, sent/ })).toBeNull()
    })
  })
})
