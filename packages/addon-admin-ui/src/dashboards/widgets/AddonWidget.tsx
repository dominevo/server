/** A widget an addon brings. What cannot be drawn keeps its place and says what stops it. */
import type { DashboardWidget } from '@dominevo/types/client'
import {
  useOptionalWidgetRegistry,
  type WidgetMetadataEntry,
  type WidgetRegistry,
  WidgetSlot,
} from '@dominevo/ui-library'
import { ArrowUpCircle, Hourglass, Puzzle, RefreshCw } from 'lucide-react'
import { type ReactNode, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useInstalledAddons } from '../data/use-installed-addons'
import type { GridSize } from '../model/layout'
import { asksFor, readAddonSettings } from './addon-settings'
import { useBundleRetry } from './bundle-retry'
import { CrashedTile } from './CrashedTile'
import { MissingTile, NotReadLink, TileLink, TileOfDevice, Waiting } from './TileCard'
import { useIcon } from './TileFrame'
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
  readonly registry: WidgetRegistry
}

/** The hub lists nothing of its addon: what the addon is doing says why. */
function MissingWidget({ widgetId, name, registry }: MissingWidgetProps): ReactNode {
  const { t } = useTranslation()
  const installed = useInstalledAddons({ watch: true })
  const addon = installed.addons.find(({ id }) => id === addonOf(widgetId))
  const running = addon?.state === 'running'
  const [runningSince, setRunningSince] = useState<number | null>(null)
  if (running !== (runningSince !== null)) setRunningSince(running ? installed.readAt : null)
  // A list from before its addon was up says nothing of its widgets.
  const listTooOld = runningSince !== null && registry.listReadAt < runningSince
  const { reload } = registry
  useEffect(() => {
    if (listTooOld) reload()
    // Once: the page reads the list again by itself while a widget is missing.
  }, [listTooOld])
  const readBoth = (): void => {
    installed.reload()
    reload()
  }

  if (installed.status === 'pending' || listTooOld) return <Waiting />
  if (installed.status === 'answered' && !addon) {
    return <MissingTile icon={Puzzle} name={name} line={t('dashboards.widget.notDrawn')} />
  }
  switch (addon?.state) {
    case 'starting':
      return (
        <MissingTile
          icon={Hourglass}
          name={name}
          line={
            <TileLink onPress={readBoth} inPicture={t('dashboards.widget.starting')}>
              {t('dashboards.widget.notReady')}
            </TileLink>
          }
        />
      )
    case 'running':
    case 'stopped':
      return <MissingTile name={name} line={t('dashboards.tile.unavailable')} />
    default:
      return <MissingTile icon={RefreshCw} name={name} line={<NotReadLink onPress={readBoth} />} />
  }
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

interface UnloadedWidgetProps {
  readonly entry: WidgetMetadataEntry
  readonly name: string
  readonly retry: () => void
}

function UnloadedWidget({ entry, name, retry }: UnloadedWidgetProps): ReactNode {
  useBundleRetry(entry.remote.remoteName, retry)
  return <CrashedTile name={name} retry={retry} />
}

interface OwnHeaderProps {
  readonly title: string | undefined
  readonly icon: string | undefined
}

/** The name and the icon a person gave it, over what the addon draws. */
function OwnHeader({ title, icon }: OwnHeaderProps): ReactNode {
  const Icon = useIcon(icon)
  return (
    <div className="flex shrink-0 items-center gap-2 px-3 pt-3 text-sm font-semibold text-foreground">
      {icon !== undefined && <Icon className="size-4 shrink-0 text-foreground-muted" aria-hidden />}
      {title !== undefined && <span className="truncate">{title}</span>}
    </div>
  )
}

function MountedWidget({ widget, size, entry, name }: MountedWidgetProps): ReactNode {
  // A new mount is what loads its code again.
  const [mount, setMount] = useState(0)
  const [deviceId] = widget.devices
  const ownIcon = widget.look?.icon
  // A title the addon asks for itself is drawn by its widget.
  const drawnByAddon = useMemo(
    () => asksFor(readAddonSettings(entry.configSchema), 'title'),
    [entry.configSchema],
  )
  const ownTitle = drawnByAddon ? undefined : textSetting(widget, 'title')
  const mounted = (
    <div className="flex h-full flex-col bg-surface">
      {(ownTitle !== undefined || ownIcon !== undefined) && (
        <OwnHeader title={ownTitle} icon={ownIcon} />
      )}
      <div className="min-h-0 flex-1 overflow-auto">
        <WidgetSlot
          key={mount}
          widgetId={widget.widgetId}
          host="dashboard"
          instanceId={widget.id}
          config={widget.config}
          deviceId={deviceId}
          columns={size.w}
          rows={size.h}
          renderProblem={() => (
            <UnloadedWidget entry={entry} name={name} retry={() => setMount((n) => n + 1)} />
          )}
        />
      </div>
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
          line={<NotReadLink onPress={() => registry?.reload()} />}
        />
      )
    case 'missing':
      return (
        registry && (
          <MissingWidget
            widgetId={widget.widgetId}
            name={title ?? t('dashboards.widget.unknown')}
            registry={registry}
          />
        )
      )
    case 'gone':
      return (
        <MissingTile
          name={title ?? t('dashboards.widget.unknown')}
          line={t('dashboards.tile.unavailable')}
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
