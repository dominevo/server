/**
 * What a press on a quick chip does (planning#1697): one command at a time, the details when it is
 * held, and never a command for a device nobody can vouch for.
 */
import type { DeviceTile } from '@dominevo/types'
import type * as UiLibraryModule from '@dominevo/ui-library'
import { ConfirmDialogProvider } from '@dominevo/ui-library'
import type { DashboardPage } from '@dominevo/types/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import '../../../../i18n'
import { alarmOff } from '../../../__fixtures__/controls'
import { render } from '../../../__fixtures__/in-host'
import { personClient } from '../../../__fixtures__/person-client'
import { lampOff, lockLocked } from '../../../__fixtures__/tiles'
import { type PageTiles, PageTilesContext } from '../../../data/page-tiles'
import { WidgetTapsContext } from '../../../widgets/Tap'
import { ChipStrip } from '../ChipStrip'

const hub = vi.hoisted(() => ({ client: { current: null as unknown }, run: vi.fn() }))
vi.mock('@dominevo/ui-library', async (importOriginal) => ({
  ...(await importOriginal<typeof UiLibraryModule>()),
  useTrpcClient: () => hub.client.current,
  useLiveEvent: () => undefined,
}))
vi.mock('../../../../contexts/auth-context', () => ({
  useAuth: () => ({ user: { id: 'bob', username: 'bob', isAdmin: false } }),
}))
vi.mock('../../../admin/send-now', () => ({
  sendNow: (send: (signal: AbortSignal) => Promise<unknown>) => send(new AbortController().signal),
}))

const opened = vi.fn<(deviceId: number) => void>()
const TAPS = { pageTitle: () => undefined, openPage: () => undefined, openDevice: opened }
const HOLD_MS = 500

interface Drawn {
  readonly tile: DeviceTile
  readonly stale?: boolean
  readonly tap?: string
}

function draw({ tile, stale = false, tap = 'action' }: Drawn): HTMLElement {
  const tiles: PageTiles = {
    tileOf: () => ({ status: 'ok', tile }),
    stale,
    connected: true,
    reload: () => undefined,
    replace: () => undefined,
    settle: () => undefined,
  }
  const page: DashboardPage = {
    id: 'pagehome',
    title: 'Home',
    sections: [],
    layouts: {},
    chips: [{ id: 'chipchip001', source: 'device', devices: [tile.authority], tap }],
  }
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ConfirmDialogProvider>
        <MemoryRouter>
          <WidgetTapsContext.Provider value={TAPS}>
            <PageTilesContext.Provider value={tiles}>
              <ChipStrip callerId="bob" page={page} />
            </PageTilesContext.Provider>
          </WidgetTapsContext.Provider>
        </MemoryRouter>
      </ConfirmDialogProvider>
    </QueryClientProvider>,
  )
  return screen.getByTestId('chip-chipchip001')
}

const settled = (): Promise<void> => act(async () => void (await Promise.resolve()))
const hold = (chip: HTMLElement): void => {
  fireEvent.pointerDown(chip)
  act(() => void vi.advanceTimersByTime(HOLD_MS))
  fireEvent.pointerUp(chip)
  fireEvent.click(chip)
}

beforeEach(() => {
  vi.useFakeTimers()
  opened.mockReset()
  hub.run.mockReset().mockReturnValue(new Promise(() => undefined))
  hub.client.current = personClient({ 'deviceTiles.run': hub.run }).client
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('a press on a quick chip', () => {
  it('sends one command while that one runs, however often it is pressed', async () => {
    const chip = draw({ tile: lampOff(1, 'Sofa') })
    fireEvent.click(chip)
    await settled()
    fireEvent.click(chip)
    fireEvent.click(chip)
    await settled()
    expect(hub.run).toHaveBeenCalledTimes(1)
    expect(chip.getAttribute('aria-busy')).toBe('true')
    expect(opened).not.toHaveBeenCalled()
  })

  it('opens the details when held, and the lift is not one more press', async () => {
    const chip = draw({ tile: lampOff(1, 'Sofa') })
    hold(chip)
    await settled()
    expect(opened).toHaveBeenCalledTimes(1)
    expect(opened).toHaveBeenCalledWith(1)
    expect(hub.run).not.toHaveBeenCalled()
  })

  it('opens the details when held while its command runs', async () => {
    const chip = draw({ tile: lampOff(1, 'Sofa') })
    fireEvent.click(chip)
    await settled()
    hold(chip)
    expect(opened).toHaveBeenCalledTimes(1)
    expect(hub.run).toHaveBeenCalledTimes(1)
  })

  it('does nothing of its own for the other button of a mouse', () => {
    const chip = draw({ tile: lampOff(1, 'Sofa') })
    expect(fireEvent.contextMenu(chip)).toBe(true)
    expect(opened).not.toHaveBeenCalled()
  })

  it.each([
    ['is away', { tile: { ...lampOff(1), state: 'offline' } }],
    ['is in a state nobody knows', { tile: { ...lampOff(1), state: 'unknown' } }],
    ['was read a while ago', { tile: lampOff(1), stale: true }],
  ] satisfies [string, Drawn][])('never runs a device that %s: it opens it', async (_, drawn) => {
    const chip = draw(drawn)
    expect(chip.getAttribute('aria-label')).toContain('opens the details')
    expect(chip.querySelector('[data-part="mark"]')).toBeNull()
    fireEvent.click(chip)
    await settled()
    expect(hub.run).not.toHaveBeenCalled()
    expect(opened).toHaveBeenCalledWith(1)
  })

  it.each([
    ['an alarm is armed', alarmOff(1)],
    ['a lock is opened', lockLocked(1)],
  ])('asks before %s', async (_, tile) => {
    const chip = draw({ tile })
    fireEvent.click(chip)
    await settled()
    expect(screen.getByRole('dialog')).toBeTruthy()
    expect(hub.run).not.toHaveBeenCalled()
  })
})
