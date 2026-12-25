/** A widget an addon brings. What cannot be drawn keeps its place and says what stops it. */
import type { DashboardWidget } from '@dominevo/types/client'
import {
  useOptionalWidgetRegistry,
  type WidgetMetadataEntry,
  WidgetSlot,
} from '@dominevo/ui-library'
import { ArrowUpCircle, Puzzle, RefreshCw } from 'lucide-react'
import { type ReactNode, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { GridSize } from '../model/layout'
import { CrashedTile } from './CrashedTile'
import { MissingTile, TileLink, Waiting } from './TileCard'
import { DASHBOARD_HOST_API, readAddonWidget } from './use-addon-widgets'
import { textSetting } from './widget-props'

interface NewerWidgetProps {
  readonly widgetId: string
  readonly name: string
  readonly hostApi: number
}

function NewerWidget({ widgetId, name, hostApi }: NewerWidgetProps): ReactNode {
  const { t } = useTranslation()
  useEffect(() => {
    // The browser console is the only log a page has.
    console.warn(
      `[dashboards] widget ${widgetId} not drawn: it needs host API ${hostApi}, this page has ${DASHBOARD_HOST_API}`,
    )
  }, [widgetId, hostApi])
  return <MissingTile icon={ArrowUpCircle} name={name} line={t('dashboards.widget.needsUpdate')} />
}

export interface AddonWidgetProps {
  readonly widget: DashboardWidget
  /** In cells. */
  readonly size: GridSize
}

interface MountedWidgetProps extends AddonWidgetProps {
  readonly entry: WidgetMetadataEntry
  readonly name: string
}

function MountedWidget({ widget, size, entry, name }: MountedWidgetProps): ReactNode {
  const { t } = useTranslation()
  // A new mount is what loads its code again.
  const [mount, setMount] = useState(0)
  const [deviceId] = widget.devices
  if (entry.requires.deviceContext && deviceId === undefined) {
    return <MissingTile name={name} line={t('dashboards.tile.unavailable')} />
  }
  return (
    <div className="h-full overflow-auto bg-surface">
      <WidgetSlot
        key={mount}
        widgetId={widget.widgetId}
        host="dashboard"
        instanceId={widget.id}
        config={widget.config}
        deviceId={deviceId}
        columns={size.w}
        rows={size.h}
        renderProblem={() => <CrashedTile name={name} retry={() => setMount((n) => n + 1)} />}
      />
    </div>
  )
}

export function AddonWidget({ widget, size }: AddonWidgetProps): ReactNode {
  const { t } = useTranslation()
  const registry = useOptionalWidgetRegistry()
  const read = readAddonWidget(registry, widget.widgetId)
  const title = textSetting(widget, 'title')
  switch (read.status) {
    case 'pending':
      return <Waiting />
    case 'failed':
      return (
        <MissingTile
          icon={RefreshCw}
          name={title ?? t('dashboards.widget.unknown')}
          line={
            <TileLink onPress={() => registry?.reload()}>
              {t('dashboards.tile.readFailed')}
            </TileLink>
          }
        />
      )
    case 'not-here':
      return (
        <MissingTile
          icon={Puzzle}
          name={title ?? t('dashboards.widget.unknown')}
          line={t('dashboards.widget.notDrawn')}
        />
      )
    case 'newer':
      return (
        <NewerWidget
          widgetId={widget.widgetId}
          name={title ?? read.entry.label}
          hostApi={read.hostApi}
        />
      )
    case 'ok':
      return (
        <MountedWidget
          widget={widget}
          size={size}
          entry={read.entry}
          name={title ?? read.entry.label}
        />
      )
  }
}
