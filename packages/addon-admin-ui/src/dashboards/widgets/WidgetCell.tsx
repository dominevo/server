/** One widget in its cell. Whatever goes wrong inside stays inside: the others keep working. */
import type { DashboardWidget } from '@dominevo/types/client'
import { ArrowUpCircle, Puzzle, TriangleAlert } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { usePageTilesContext } from '../data/page-tiles'
import { CellBoundary } from './CellBoundary'
import { coreWidgetOf } from './registry'
import { MissingTile, TileLink } from './TileCard'
import { textSetting } from './widget-props'

function UnknownWidget({ widget }: { readonly widget: DashboardWidget }): ReactNode {
  const { t } = useTranslation()
  const newer = widget.source === 'core'
  return (
    <MissingTile
      icon={newer ? ArrowUpCircle : Puzzle}
      name={textSetting(widget, 'title') ?? t('dashboards.widget.unknown')}
      line={t(newer ? 'dashboards.widget.needsUpdate' : 'dashboards.widget.notDrawn')}
    />
  )
}

/** What the hub last said of its devices: a new answer may draw what the last one could not. */
function useAnswers(widget: DashboardWidget): readonly unknown[] {
  const { tileOf } = usePageTilesContext()
  return widget.devices.map((id) => {
    const read = tileOf(id)
    return read.status === 'ok' ? read.tile : read.status
  })
}

export function WidgetCell({ widget }: { readonly widget: DashboardWidget }): ReactNode {
  const { t } = useTranslation()
  const answers = useAnswers(widget)
  const known = coreWidgetOf(widget)
  if (!known) return <UnknownWidget widget={widget} />
  const Widget = known.component
  return (
    <CellBoundary
      name={`widget ${widget.widgetId}`}
      drawnFrom={[widget, ...answers]}
      fallback={(retry) => (
        <MissingTile
          icon={TriangleAlert}
          name={textSetting(widget, 'title') ?? t(`dashboards.widget.${widget.widgetId}`)}
          line={
            <>
              {t('dashboards.widget.crashed')}{' '}
              <TileLink onPress={retry}>{t('dashboards.retry')}</TileLink>
            </>
          }
        />
      )}
    >
      <Widget widget={widget} />
    </CellBoundary>
  )
}
