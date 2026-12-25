/** A widget an addon brings. What cannot be drawn keeps its place and says what stops it. */
import type { DashboardWidget } from '@dominevo/types/client'
import {
  useOptionalWidgetRegistry,
  type WidgetMetadataEntry,
  WidgetSlot,
} from '@dominevo/ui-library'
import { ArrowUpCircle, Hourglass, Puzzle, RefreshCw } from 'lucide-react'
import { type ReactNode, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useInstalledAddons } from '../data/use-installed-addons'
import type { GridSize } from '../model/layout'
import { CrashedTile } from './CrashedTile'
import { MissingTile, TileLink, TileOfDevice, Waiting } from './TileCard'
import { addonOf, DASHBOARD_HOST_API, readAddonWidget } from './use-addon-widgets'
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

interface MissingWidgetProps {
  readonly widgetId: string
  readonly name: string
  readonly lookAgain: () => void
}

/** The hub lists nothing of its addon: gone only when the addon is, else it is still starting. */
function MissingWidget({ widgetId, name, lookAgain }: MissingWidgetProps): ReactNode {
  const { t } = useTranslation()
  const installed = useInstalledAddons({ watch: true })
  if (installed.status === 'pending') return <Waiting />
  if (installed.status === 'failed') {
    return (
      <MissingTile
        icon={RefreshCw}
        name={name}
        line={<TileLink onPress={installed.reload}>{t('dashboards.tile.readFailed')}</TileLink>}
      />
    )
  }
  if (installed.addons.some(({ id }) => id === addonOf(widgetId))) {
    return (
      <MissingTile
        icon={Hourglass}
        name={name}
        line={<TileLink onPress={lookAgain}>{t('dashboards.widget.notReady')}</TileLink>}
      />
    )
  }
  return <MissingTile icon={Puzzle} name={name} line={t('dashboards.widget.notDrawn')} />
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
  // A new mount is what loads its code again.
  const [mount, setMount] = useState(0)
  const [deviceId] = widget.devices
  const mounted = (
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
  if (deviceId === undefined && !entry.requires.deviceContext) return mounted
  // The widget would ask about a device this person may not see, and draw it as one with no news.
  return (
    <TileOfDevice deviceId={deviceId} title={name}>
      {() => mounted}
    </TileOfDevice>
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
    case 'missing':
      return (
        <MissingWidget
          widgetId={widget.widgetId}
          name={title ?? t('dashboards.widget.unknown')}
          lookAgain={() => registry?.reload()}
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
