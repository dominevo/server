/** A widget whose code did not load is tried again: the real slot, registry and federation runtime. */
import { type WidgetProps, WidgetRegistryProvider } from '@dominevo/ui-library'
import { init, registerPlugins } from '@module-federation/runtime'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { addonWidget, listed, tilesOf } from '../../__fixtures__/addon-widgets'
import { PageTilesContext } from '../../data/page-tiles'
import { WidgetCell } from '../WidgetCell'

const LISTED = vi.hoisted(() => ({ data: [] as unknown[], isError: false }))
vi.mock('../../../../../ui-library/src/generated/system-hooks', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useAddonWidgetsListWidgets: () => LISTED,
}))
vi.mock('../../../../../ui-library/src/hooks/use-live-event', () => ({
  useLiveEvent: () => undefined,
}))

const hub = { up: false }
const Clock = ({ instanceId }: WidgetProps) => <p>{`Ten past nine in ${instanceId}`}</p>

init({ name: 'spec_host', remotes: [] })
registerPlugins([
  {
    name: 'fake-hub',
    async loadEntry() {
      if (!hub.up) throw new Error('no answer')
      return { init: () => undefined, get: () => async () => ({ default: { clock: Clock } }) }
    },
  },
])

afterEach(() => {
  cleanup()
  hub.up = false
  vi.useRealTimers()
  vi.restoreAllMocks()
})

function show(remoteName: string): void {
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  LISTED.data = [
    listed({ remote: { remoteName, exposedModule: './widgets', componentKey: 'clock' } }),
  ]
  render(
    <QueryClientProvider client={new QueryClient()}>
      <WidgetRegistryProvider>
        <PageTilesContext.Provider value={tilesOf({ status: 'pending' })}>
          <WidgetCell widget={addonWidget('clock001')} size={{ w: 4, h: 2 }} />
        </PageTilesContext.Provider>
      </WidgetRegistryProvider>
    </QueryClientProvider>,
  )
}

it('draws the widget once the hub is back, without reloading the page', async () => {
  show('pressed_widgets')
  const again = await screen.findByRole('button', { name: 'Try again' })
  fireEvent.click(again)
  expect(await screen.findByRole('button', { name: 'Try again' })).toBeTruthy()
  hub.up = true
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  expect(await screen.findByText('Ten past nine in clock001')).toBeTruthy()
})

it('draws it by itself when nobody is there to press', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  show('unattended_widgets')
  await screen.findByRole('button', { name: 'Try again' })
  hub.up = true
  await vi.advanceTimersByTimeAsync(60_000)
  expect(await screen.findByText('Ten past nine in clock001')).toBeTruthy()
})
