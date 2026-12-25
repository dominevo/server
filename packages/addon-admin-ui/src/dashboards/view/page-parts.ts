/** What the view and the editor both ask of a page. */
import type {
  DashboardPage,
  DashboardSection,
  DashboardWidget,
  PageLayout,
} from '@dominevo/types/client'
import { useMemo } from 'react'
import type { GridSize } from '../model/layout'
import { coreWidgetOf } from '../widgets/registry'

/** The devices the hub is asked about: a core widget from a newer hub is not drawn, and asks nothing. */
export const devicesOf = (page: DashboardPage): readonly number[] =>
  page.sections
    .flatMap((section) => section.widgets)
    .flatMap((widget) => (widget.source === 'addon' || coreWidgetOf(widget) ? widget.devices : []))

export interface PageParts {
  readonly widgets: ReadonlyMap<string, DashboardWidget>
  readonly sections: ReadonlyMap<string, DashboardSection>
}

export function usePageParts(page: DashboardPage): PageParts {
  return useMemo(
    () => ({
      widgets: new Map(
        page.sections.flatMap((section) => section.widgets.map((one) => [one.id, one] as const)),
      ),
      sections: new Map(page.sections.map((section) => [section.id, section] as const)),
    }),
    [page],
  )
}

/** How many cells each widget takes in `layout`. */
export const useWidgetSizes = (layout: PageLayout): ReadonlyMap<string, GridSize> =>
  useMemo(
    () =>
      new Map(
        layout.sections.flatMap(({ widgets }) =>
          widgets.map(({ id, w, h }) => [id, { w, h }] as const),
        ),
      ),
    [layout],
  )
