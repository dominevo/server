/** One widget in its cell. Whatever goes wrong inside stays inside: the others keep working. */
import type { DashboardWidget } from '@dominevo/types/client'
import { useOptionalWidgetRegistry } from '@dominevo/ui-library'
import { ArrowUpCircle, Puzzle } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useAutoWidgets } from '../data/auto-widgets'
import { useFollowed } from '../data/followed'
import { usePageTilesContext } from '../data/page-tiles'
import { roomIdOf } from '../data/rooms'
import type { GridSize } from '../model/layout'
import { drawnStyleOf } from '../model/style-sizes'
import { AddonWidget } from './AddonWidget'
import { CellBoundary } from './CellBoundary'
import { CrashedTile } from './CrashedTile'
import { coreWidgetOf } from './registry'
import { isCameraView, StyledWidget } from './style/StyledWidget'
import { TapCell } from './Tap'
import { MissingTile } from './TileCard'
import { useWidgetLabel } from './use-addon-widgets'
import { textSetting } from './widget-props'

/** Not a widget this version has: a core one is from a newer hub. */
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

interface CrashedWidgetProps {
  readonly widget: DashboardWidget
  readonly retry: () => void
}

function CrashedWidget({ widget, retry }: CrashedWidgetProps): ReactNode {
  const { t } = useTranslation()
  const registry = useOptionalWidgetRegistry()
  const ownName =
    widget.source === 'core'
      ? t(`dashboards.widget.${widget.widgetId}`)
      : (registry?.metadata(widget.widgetId)?.label ?? t('dashboards.widget.unknown'))
  return <CrashedTile name={textSetting(widget, 'title') ?? ownName} retry={retry} />
}

/** What the hub last said of its devices: a new answer may draw what the last one could not. */
function useAnswers(widget: DashboardWidget): readonly unknown[] {
  const { tileOf } = usePageTilesContext()
  const { rooms, people } = useFollowed()
  const worked = useAutoWidgets().readOf(widget.id)
  const roomId = roomIdOf(widget)
  const room = roomId === undefined ? undefined : rooms.readOf(roomId)
  const household = widget.widgetId === 'people' ? people.readOf(widget) : undefined
  const followed = [
    ...(room?.status === 'ok' ? room.room.deviceIds : []),
    ...(household?.status === 'ok' ? household.people.flatMap(({ deviceIds }) => deviceIds) : []),
  ]
  const tiles = [...widget.devices, ...followed].map((id) => {
    const read = tileOf(id)
    return read.status === 'ok' ? read.tile : read.status
  })
  return [
    ...tiles,
    room?.status === 'ok' ? room.room : room?.status,
    household?.status,
    worked.status === 'ok' ? worked.answer : worked.status,
  ]
}

export interface WidgetCellProps {
  readonly widget: DashboardWidget
  /** In cells. */
  readonly size: GridSize
}

export function WidgetCell({ widget, size }: WidgetCellProps): ReactNode {
  const answers = useAnswers(widget)
  const labelOf = useWidgetLabel(usePageTilesContext())
  const core = coreWidgetOf(widget)
  // Without a style it is drawn as before there were any.
  const isStyled = drawnStyleOf(widget) !== null
  const Core = isStyled ? StyledWidget : core?.component
  if (!Core && widget.source !== 'addon') return <UnknownWidget widget={widget} />
  return (
    <TapCell
      widget={widget}
      name={labelOf(widget)}
      usual={isStyled && !isCameraView(widget) ? 'card' : (core?.usualTap ?? 'own')}
    >
      <CellBoundary
        name={`widget ${widget.widgetId}`}
        drawnFrom={[widget, ...answers]}
        fallback={(retry) => <CrashedWidget widget={widget} retry={retry} />}
      >
        {Core ? <Core widget={widget} size={size} /> : <AddonWidget widget={widget} size={size} />}
      </CellBoundary>
    </TapCell>
  )
}
