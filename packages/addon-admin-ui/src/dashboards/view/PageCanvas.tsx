/** One page of a dashboard, to look at and to use: its grid, over the tiles of its devices. */
import type {
  DashboardBreakpoint,
  DashboardPage,
  DashboardSection,
  DashboardWidget,
} from '@dominevo/types/client'
import { Button, EmptyState } from '@dominevo/ui-library'
import { LayoutGrid, TriangleAlert } from 'lucide-react'
import { type ReactNode, useCallback, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { type PageTiles, PageTilesContext, usePageTiles } from '../data/page-tiles'
import { GridCanvas } from '../grid/GridCanvas'
import { layoutFor } from '../model/derive'
import { coreWidgetOf } from '../widgets/registry'
import { SectionHeader } from '../widgets/SectionHeader'
import { WidgetCell } from '../widgets/WidgetCell'
import { textSetting } from '../widgets/widget-props'

const nothing = (): void => undefined

/** The devices the hub is asked about: a widget nobody draws here asks nothing. */
const devicesOf = (page: DashboardPage): readonly number[] =>
  page.sections
    .flatMap((section) => section.widgets)
    .flatMap((widget) => (coreWidgetOf(widget) ? widget.devices : []))

interface PageParts {
  readonly widgets: ReadonlyMap<string, DashboardWidget>
  readonly sections: ReadonlyMap<string, DashboardSection>
}

function usePageParts(page: DashboardPage): PageParts {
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

function StaleNotice({ tiles }: { readonly tiles: PageTiles }): ReactNode {
  const { t } = useTranslation()
  return (
    <p role="status" className="mb-3 flex items-center gap-2 text-xs text-warning">
      <TriangleAlert className="size-4 shrink-0" aria-hidden />
      <span className="min-w-0 flex-1">{t('dashboards.stale')}</span>
      <Button type="button" variant="ghost" size="sm" onClick={tiles.reload}>
        {t('dashboards.retry')}
      </Button>
    </p>
  )
}

export interface PageCanvasProps {
  readonly callerId: string
  readonly page: DashboardPage
  readonly breakpoint: DashboardBreakpoint
}

export function PageCanvas({ callerId, page, breakpoint }: PageCanvasProps): ReactNode {
  const { t } = useTranslation()
  const deviceIds = useMemo(() => devicesOf(page), [page])
  const tiles = usePageTiles(callerId, deviceIds)
  const { layout } = useMemo(() => layoutFor(page, breakpoint), [page, breakpoint])
  const { widgets, sections } = usePageParts(page)
  const narrow = breakpoint === 'phone'

  const renderWidget = useCallback(
    (id: string): ReactNode => {
      const widget = widgets.get(id)
      return widget ? <WidgetCell widget={widget} /> : null
    },
    [widgets],
  )
  const renderSectionHeader = useCallback(
    (id: string): ReactNode => {
      const section = sections.get(id)
      return section ? <SectionHeader section={section} narrow={narrow} /> : null
    },
    [sections, narrow],
  )
  const widgetName = (id: string): string => {
    const widget = widgets.get(id)
    if (!widget) return ''
    const read = widget.devices[0] === undefined ? undefined : tiles.tileOf(widget.devices[0])
    return (
      textSetting(widget, 'title') ??
      (read?.status === 'ok' ? read.tile.name : t('dashboards.tile.device'))
    )
  }

  if (page.sections.length === 0) {
    return (
      <EmptyState
        icon={LayoutGrid}
        title={t('dashboards.emptyPage.title')}
        description={t('dashboards.emptyPage.description')}
      />
    )
  }
  return (
    <PageTilesContext.Provider value={tiles}>
      {tiles.stale && <StaleNotice tiles={tiles} />}
      <GridCanvas
        sections={layout.sections}
        breakpoint={breakpoint}
        editing={false}
        selectedId={null}
        onSelect={nothing}
        onMoveWidget={nothing}
        onResizeWidget={nothing}
        onMoveSection={nothing}
        onResizeSection={nothing}
        widgetName={widgetName}
        sectionTitle={(id) => sections.get(id)?.title ?? ''}
        renderWidget={renderWidget}
        renderSectionHeader={renderSectionHeader}
      />
    </PageTilesContext.Provider>
  )
}
