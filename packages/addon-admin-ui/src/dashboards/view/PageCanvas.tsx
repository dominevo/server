/** One page of a dashboard, to look at and to use: its grid, over the tiles of its devices. */
import {
  DASHBOARD_COLUMNS,
  type DashboardBreakpoint,
  type DashboardPage,
} from '@dominevo/types/client'
import { Button, EmptyState } from '@dominevo/ui-library'
import { EyeOff, LayoutGrid, Pencil, TriangleAlert } from 'lucide-react'
import { type ReactNode, useCallback, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import {
  type AutoWidgets,
  AutoWidgetsContext,
  autoItemsOf,
  useAutoWidgetsRead,
} from '../data/auto-widgets'
import { type Followed, FollowedContext, useFollowedRead } from '../data/followed'
import { type PageTiles, PageTilesContext } from '../data/page-tiles'
import { useVerdicts } from '../data/use-verdicts'
import { useWidgetTiles } from '../data/widget-tiles'
import { GridCanvas } from '../grid/GridCanvas'
import { layoutFor } from '../model/derive'
import { conditionsOf, hiddenOn, shownLayout, widgetsOf } from '../model/visibility'
import { SectionHeader } from '../widgets/SectionHeader'
import { useAddonWidgetsReread, useWidgetLabel } from '../widgets/use-addon-widgets'
import { WidgetCell } from '../widgets/WidgetCell'
import { ChipStrip } from './chips/ChipStrip'
import { devicesOf, usePageParts, useWidgetSizes } from './page-parts'

const nothing = (): void => undefined

export interface StaleNoticeProps {
  readonly tiles: PageTiles
  readonly auto: AutoWidgets
  readonly followed: Followed
}

/** Something on the page could not be read again; nothing when all of it was. */
export function StaleNotice({ tiles, auto, followed }: StaleNoticeProps): ReactNode {
  const { t } = useTranslation()
  if (!tiles.stale && !auto.stale && !followed.stale) return null
  const readAgain = (): void => {
    if (tiles.stale) tiles.reload()
    if (auto.stale) auto.reload()
    if (followed.stale) followed.reload()
  }
  return (
    <p role="status" className="mb-3 flex items-center gap-2 text-xs text-warning">
      <TriangleAlert className="size-4 shrink-0" aria-hidden />
      <span className="min-w-0 flex-1">{t('dashboards.stale')}</span>
      {/* Without the hub nothing can be read; it is read by itself when the hub is back. */}
      {tiles.connected && (
        <Button type="button" variant="ghost" size="sm" onClick={readAgain}>
          {t('dashboards.retry')}
        </Button>
      )}
    </p>
  )
}

export interface PageCanvasProps {
  readonly callerId: string
  readonly page: DashboardPage
  readonly breakpoint: DashboardBreakpoint
  /** Offered on a page with nothing on it; absent for who may only look. */
  readonly onEdit?: (() => void) | undefined
}

export function PageCanvas({ callerId, page, breakpoint, onEdit }: PageCanvasProps): ReactNode {
  const { t } = useTranslation()
  const onPage = useMemo(() => widgetsOf(page), [page])
  const autoItems = useMemo(() => autoItemsOf(onPage), [onPage])
  const auto = useAutoWidgetsRead(callerId, autoItems)
  const followed = useFollowedRead(callerId, onPage)
  const own = useMemo(() => devicesOf(page), [page])
  const others = useMemo(
    () => [...auto.deviceIds, ...followed.deviceIds],
    [auto.deviceIds, followed.deviceIds],
  )
  const tiles = useWidgetTiles(callerId, own, others)
  useAddonWidgetsReread(page)
  const conditions = useMemo(() => conditionsOf(page), [page])
  const verdictOf = useVerdicts(callerId, conditions)
  const layout = useMemo(() => {
    const hidden = hiddenOn(page, {
      breakpoint,
      callerId,
      verdictOf,
      isEmpty: auto.isEmpty,
    })
    const stored = layoutFor(page, breakpoint).layout
    return shownLayout(stored, hidden, DASHBOARD_COLUMNS[breakpoint])
  }, [page, breakpoint, callerId, verdictOf, auto.isEmpty])
  // What is said of a room counts what is hidden in it too.
  const { widgets, sections } = usePageParts(page)
  const sizes = useWidgetSizes(layout)
  const labelOf = useWidgetLabel(tiles)
  const narrow = breakpoint === 'phone'

  const renderWidget = useCallback(
    (id: string): ReactNode => {
      const widget = widgets.get(id)
      const size = sizes.get(id)
      return widget && size ? <WidgetCell widget={widget} size={size} /> : null
    },
    [widgets, sizes],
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
    return widget ? labelOf(widget) : ''
  }

  const lone = (state: ReactNode): ReactNode => (
    <PageTilesContext.Provider value={tiles}>
      <ChipStrip callerId={callerId} page={page} />
      {state}
    </PageTilesContext.Provider>
  )
  if (page.sections.length === 0) {
    return lone(
      <EmptyState
        icon={LayoutGrid}
        title={t('dashboards.emptyPage.title')}
        description={t('dashboards.emptyPage.description')}
        action={
          onEdit && (
            <Button type="button" onClick={onEdit}>
              <Pencil className="size-4" aria-hidden />
              {t('dashboards.edit.open')}
            </Button>
          )
        }
      />,
    )
  }
  if (layout.sections.length === 0) {
    return lone(
      <EmptyState
        icon={EyeOff}
        title={t('dashboards.allHidden.title')}
        description={t('dashboards.allHidden.description')}
      />,
    )
  }
  return (
    <AutoWidgetsContext.Provider value={auto}>
      <FollowedContext.Provider value={followed}>
        <PageTilesContext.Provider value={tiles}>
          <StaleNotice tiles={tiles} auto={auto} followed={followed} />
          <ChipStrip callerId={callerId} page={page} />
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
      </FollowedContext.Provider>
    </AutoWidgetsContext.Provider>
  )
}
