// @vitest-environment jsdom
/**
 * The embed page as the viewer drives it: `open-confirm` arrives on `window` AND `document`,
 * the page arms the card's own prompt for the shown device, and nothing runs until the user
 * confirms.
 */
import { REQUEST_SETTLE_MS } from '@dominevo/ui-library'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const hub = vi.hoisted(() => ({
  command: vi.fn(),
  access: vi.fn(),
}))

vi.mock('@dominevo/ui-library', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@dominevo/ui-library')>()
  return {
    ...actual,
    useSystem: () => ({
      trpcClient: { auth: { deviceAccess: { query: hub.access } } },
      setToken: vi.fn(),
      reconnect: vi.fn(),
    }),
    useThemeMode: () => ({ resolvedMode: 'dark', setMode: vi.fn() }),
  }
})
vi.mock('../../contexts/auth-context', () => ({ useAuth: () => ({ user: { isAdmin: true } }) }))
vi.mock('../../modules/device-detail', async () => {
  const { ArmedButton: Armed } = await import('@dominevo/ui-library')
  return {
    DeviceDetailModule: (props: { deviceId: number }): ReactNode => (
      <Armed confirmWord="siren" onConfirm={() => hub.command(props.deviceId)} testId="sound">
        Sound
      </Armed>
    ),
  }
})

import { EmbedDevicePage } from '../EmbedDevicePage'

const GRANT = { view: true, command: true }

function mount(): void {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/embed/device/7?host=viewer']}>
        <Routes>
          <Route path="/embed/device/:deviceId" element={<EmbedDevicePage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

/** What the viewer's injected script does: one event object, dispatched on both targets. */
function send(message: object, targets: 'both' | 'window' | 'document' = 'both'): void {
  const ev = new MessageEvent('message', { data: JSON.stringify(message) })
  act(() => {
    if (targets !== 'document') window.dispatchEvent(ev)
    if (targets !== 'window') document.dispatchEvent(ev)
  })
}
const ask = (extra: object = {}) => ({ type: 'open-confirm', deviceId: 7, word: 'siren', ...extra })
const armed = (): string | null =>
  screen.getByTestId('sound').closest('[data-armed]')?.getAttribute('data-armed') ?? null
const wait = (ms: number): void => {
  act(() => {
    vi.advanceTimersByTime(ms)
  })
}
const loaded = async (): Promise<void> => {
  for (let i = 0; i < 20; i++) {
    await act(async () => {
      await Promise.resolve()
      vi.advanceTimersByTime(1)
    })
  }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date', 'performance'] })
  hub.access.mockResolvedValue(GRANT)
  hub.command.mockReset()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('EmbedDevicePage open-confirm, as the viewer sends it', () => {
  it('arms one prompt from one message on window and document, and runs nothing', async () => {
    mount()
    await loaded()
    send(ask())
    expect(armed()).toBe('true')
    expect(screen.getAllByTestId('dc-armed-cancel')).toHaveLength(1)
    expect(hub.command).not.toHaveBeenCalled()
  })

  it('runs the command once, after the user confirms', async () => {
    mount()
    await loaded()
    send(ask())
    wait(REQUEST_SETTLE_MS + 1)
    fireEvent.pointerDown(screen.getByTestId('sound'))
    fireEvent.click(screen.getByTestId('sound'))
    expect(hub.command).toHaveBeenCalledTimes(1)
    expect(hub.command).toHaveBeenCalledWith(7)
  })

  it('does not re-arm after Cancel, also when window and document fall in separate tasks', async () => {
    mount()
    await loaded()
    send(ask(), 'window')
    expect(armed()).toBe('true')
    fireEvent.click(screen.getByTestId('dc-armed-cancel'))
    expect(armed()).toBe('false')
    wait(30)
    send(ask(), 'document')
    expect(armed()).toBe('false')
  })

  it('opens again for a later deliberate message', async () => {
    mount()
    await loaded()
    send(ask())
    fireEvent.click(screen.getByTestId('dc-armed-cancel'))
    wait(2_000)
    send(ask())
    expect(armed()).toBe('true')
  })

  it('refuses another device and an unknown word', async () => {
    mount()
    await loaded()
    send(ask({ deviceId: 8 }))
    send(ask({ word: 'open' }))
    expect(armed()).toBe('false')
  })

  it('holds a message that arrives before the grant, then opens it', async () => {
    let grant: (value: typeof GRANT) => void = () => undefined
    hub.access.mockReturnValue(new Promise<typeof GRANT>((resolve) => (grant = resolve)))
    mount()
    send(ask())
    grant(GRANT)
    await loaded()
    expect(armed()).toBe('true')
  })

  it('opens nothing for a session that may not command the device', async () => {
    hub.access.mockResolvedValue({ view: true, command: false })
    mount()
    await loaded()
    send(ask())
    expect(armed()).toBe('false')
  })
})
