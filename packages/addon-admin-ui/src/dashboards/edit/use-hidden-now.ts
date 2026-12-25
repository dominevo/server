import type { DashboardPage } from '@dominevo/types/client'
import { useMemo } from 'react'
import { useAutoWidgets } from '../data/auto-widgets'
import { useVerdicts } from '../data/use-verdicts'
import { conditionsOf, hiddenBecause } from '../model/visibility'
import { useWhyHidden } from './use-why-hidden'
import type { Editing } from './VisibilityFields'

/** Why each widget of the page is hidden now, for who edits and on the size they edit; by its id. */
export function useHiddenNow(page: DashboardPage, editing: Editing): ReadonlyMap<string, string> {
  const { callerId, breakpoint } = editing
  const widgets = useMemo(() => page.sections.flatMap((section) => section.widgets), [page])
  const conditions = useMemo(() => conditionsOf(page), [page])
  const verdictOf = useVerdicts(callerId, conditions)
  const { isEmpty } = useAutoWidgets()
  const namesPeople = widgets.some(({ visible }) => visible?.people !== undefined)
  const whyHidden = useWhyHidden({ ...editing, namesPeople, screen: breakpoint })
  return useMemo(
    () =>
      new Map(
        widgets.flatMap((widget) => {
          const because = hiddenBecause(widget, { breakpoint, callerId, verdictOf, isEmpty })
          return because === null ? [] : [[widget.id, whyHidden(widget, because)] as const]
        }),
      ),
    [widgets, breakpoint, callerId, verdictOf, isEmpty, whyHidden],
  )
}
