/**
 * AdminViewSwitch — the views of ONE tab as a segmented control on `?view=`.
 *
 * A page that sits under an `AdminTabs` strip (which owns `?tab=`) cannot add a second tab
 * strip; its own sub-views are a `ViewSwitch` here. The active view is in the URL (replace,
 * not push) and the params a view owns are dropped when the operator leaves it. One view is
 * not rendered as a control (`ViewSwitch` hides itself).
 */
import { ViewSwitch } from '@dominevo/ui-library'
import type { ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import { StableTabPanel } from './StableTabPanel'

export interface AdminView {
  readonly id: string
  readonly label: string
  readonly content: ReactNode
  /** URL params that belong to this view; dropped when the operator leaves it. */
  readonly ownedParams?: readonly string[]
}

export interface AdminViewSwitchProps {
  readonly views: readonly AdminView[]
  readonly ariaLabel: string
  readonly defaultView?: string
  /** Search-param carrying the active view id. Default `view`. */
  readonly paramName?: string
}

export function AdminViewSwitch({
  views,
  ariaLabel,
  defaultView,
  paramName = 'view',
}: AdminViewSwitchProps): ReactNode {
  const [searchParams, setSearchParams] = useSearchParams()
  const urlView = searchParams.get(paramName)
  const fallback = defaultView ?? views[0]?.id ?? ''
  const activeId = views.some((v) => v.id === urlView) ? (urlView ?? fallback) : fallback
  const active = views.find((v) => v.id === activeId) ?? views[0]

  const select = (id: string): void => {
    const next = new URLSearchParams(searchParams)
    if (id !== activeId) {
      for (const param of active?.ownedParams ?? []) next.delete(param)
    }
    next.set(paramName, id)
    setSearchParams(next, { replace: true })
  }

  return (
    <div className="space-y-3">
      <ViewSwitch
        ariaLabel={ariaLabel}
        value={activeId}
        onChange={select}
        options={views.map((v) => ({ id: v.id, label: v.label }))}
      />
      <StableTabPanel tabKey={activeId}>{active?.content}</StableTabPanel>
    </div>
  )
}
