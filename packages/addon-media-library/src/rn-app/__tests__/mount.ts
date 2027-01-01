import { cloneElement, createElement, type ReactElement } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, type RenderResult } from '@testing-library/react'
import { fakeHost, resetFakeHost, type FakeHost, type HubAnswer } from './host-stubs/fake-host.js'

/** Mounts a screen against the fake host: `hub` answers `mediaLibrary.<method>` calls; the cache is fresh. */
export function mountScreen(
  element: ReactElement,
  hub: Record<string, HubAnswer> = {},
  tweak: (host: FakeHost) => void = () => undefined,
): RenderResult & { readonly again: () => void; readonly client: QueryClient } {
  resetFakeHost()
  Object.assign(fakeHost.hub, hub)
  tweak(fakeHost)
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  const tree = (): ReactElement =>
    createElement(QueryClientProvider, { client }, cloneElement(element))
  const view = render(tree())
  return Object.assign(view, { again: () => view.rerender(tree()), client })
}
