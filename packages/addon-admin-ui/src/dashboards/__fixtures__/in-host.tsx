/** `render` and `renderHook` of the specs, under the host the admin UI gives the dashboards. */
import {
  type Queries,
  type queries,
  type RenderHookOptions,
  type RenderHookResult,
  type RenderOptions,
  type RenderResult,
  render as renderBare,
  renderHook as renderHookBare,
} from '@testing-library/react'
import type { ComponentType, ReactNode } from 'react'
import { AdminDashboardHost } from '../admin/AdminDashboardHost'

type Wrapper = ComponentType<{ readonly children: ReactNode }>

function inHost(Own: Wrapper | undefined): Wrapper {
  return function InHost({ children }) {
    return <AdminDashboardHost>{Own ? <Own>{children}</Own> : children}</AdminDashboardHost>
  }
}

export const render = (
  ui: ReactNode,
  options?: Omit<RenderOptions<Queries & typeof queries>, 'wrapper'> & { wrapper?: Wrapper },
): RenderResult => renderBare(ui, { ...options, wrapper: inHost(options?.wrapper) })

export function renderHook<Result, Props>(
  hook: (props: Props) => Result,
  options?: Omit<RenderHookOptions<Props>, 'wrapper'> & { wrapper?: Wrapper },
): RenderHookResult<Result, Props> {
  return renderHookBare(hook, { ...options, wrapper: inHost(options?.wrapper) })
}
