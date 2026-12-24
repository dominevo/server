/** What the view and the editor both ask of a page. */
import type { DashboardPage, DashboardSection, DashboardWidget } from '@dominevo/types/client'
import type { TFunction } from 'i18next'
import { useMemo } from 'react'
import type { PageTiles } from '../data/page-tiles'
import { coreWidgetOf } from '../widgets/registry'
import { textSetting } from '../widgets/widget-props'

/** The devices the hub is asked about: a widget nobody draws here asks nothing. */
export const devicesOf = (page: DashboardPage): readonly number[] =>
  page.sections
    .flatMap((section) => section.widgets)
    .flatMap((widget) => (coreWidgetOf(widget) ? widget.devices : []))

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

/** What a widget is called: the title it was given, else the name of its device. */
export function widgetLabel(
  widget: DashboardWidget,
  tiles: Pick<PageTiles, 'tileOf'>,
  t: TFunction,
): string {
  const [device] = widget.devices
  const read = device === undefined ? undefined : tiles.tileOf(device)
  return (
    textSetting(widget, 'title') ??
    (read?.status === 'ok' ? read.tile.name : t('dashboards.tile.device'))
  )
}
