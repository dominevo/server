/** What the registry tells a page about the widgets of addons: which there are, and if it knows. */

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { WidgetSlot } from '../../composites/widget-slot'
import { useWidgetRegistry, WidgetRegistryProvider } from '../widget-registry'

const hub = vi.hoisted(() => ({ answer: vi.fn() }))
vi.mock('../../generated/system-hooks.js', () => ({ useAddonWidgetsListWidgets: hub.answer }))
vi.mock('../../hooks/use-live-event.js', () => ({ useLiveEvent: () => undefined }))
vi.mock('@module-federation/runtime', () => ({
  registerRemotes: () => undefined,
  loadRemote: async () => ({ default: {} }),
  init: () => undefined,
}))

const CLOCK = {
  addonId: 'demo',
  stableId: 'clock',
  label: 'Clock',
  tab: 'dashboard',
  kind: 'remote',
  remote: { remoteName: 'demo_widgets', exposedModule: './widgets', componentKey: 'clock' },
  bundleUrl: '/api/addon-widgets/demo/remoteEntry.js',
  hosts: ['dashboard'],
  requires: { deviceContext: false, integrationContext: false, hostApi: 3 },
  configSchema: { sections: [] },
  preAuth: true,
}

function Told() {
  const registry = useWidgetRegistry()
  const clock = registry.metadata('demo/clock')
  return (
    <>
      <output data-testid="state">{registry.listState}</output>
      <output data-testid="read-at">{registry.listReadAt}</output>
      <output data-testid="clock">
        {JSON.stringify([clock?.requires.hostApi, clock?.configSchema, clock?.preAuth])}
      </output>
    </>
  )
}

const show = (what = <Told />) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <WidgetRegistryProvider>{what}</WidgetRegistryProvider>
    </QueryClientProvider>,
  )

const textOf = (id: string): string | null => screen.getByTestId(id).textContent

beforeEach(() => hub.answer.mockReset())
afterEach(cleanup)

it.each([
  ['pending', { data: undefined, isError: false }],
  ['failed', { data: undefined, isError: true }],
  ['answered', { data: [], isError: false }],
  // A list read once is still what is known when a later read fails.
  ['answered', { data: [], isError: true }],
])('says the list is %s', (state, answer) => {
  hub.answer.mockReturnValue(answer)
  show()
  expect(textOf('state')).toBe(state)
})

it('says when the list was read', () => {
  hub.answer.mockReturnValue({ data: [], isError: false, dataUpdatedAt: 1234 })
  show()
  expect(textOf('read-at')).toBe('1234')
})

it('hands on the host API, the settings and the sign-in mark a widget declares', () => {
  hub.answer.mockReturnValue({ data: [CLOCK], isError: false })
  show()
  expect(textOf('clock')).toBe('[3,{"sections":[]},true]')
})

it('lets the host draw what a slot cannot show', () => {
  hub.answer.mockReturnValue({ data: [], isError: false })
  show(<WidgetSlot widgetId="demo/gone" host="dashboard" renderProblem={(why) => <p>{why}</p>} />)
  expect(screen.getByText('unknown')).toBeTruthy()
})
