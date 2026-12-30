/**
 * One page of a dashboard: its tiles by name. The tiles are not drawn on a page yet, and the screen
 * says so.
 */
import type { DashboardPage } from '@dominevo/types/client'
import { useKitTheme } from '@dominevo/viewer-kit'
import { type ReactElement, useMemo } from 'react'
import { Text, useWindowDimensions, View } from 'react-native'
import { useWidgetTiles } from '../dashboards/data/widget-tiles'
import { breakpointOf } from '../dashboards/model/breakpoints'
import { devicesOf, orderedWidgets, widgetNameOf } from '../dashboards/model/widget-name'
import { PERSON } from './native-host'
import { useWords } from './words'

const NO_DEVICES: readonly number[] = []

interface DashboardPageListProps {
  readonly page: DashboardPage
}

export function DashboardPageList({ page }: DashboardPageListProps): ReactElement {
  const { colors, spacing, typography } = useKitTheme()
  const text = useWords()
  const { width } = useWindowDimensions()
  const ids = useMemo(() => devicesOf(page), [page])
  const tiles = useWidgetTiles(PERSON, ids, NO_DEVICES)
  const widgets = orderedWidgets(page, breakpointOf(width))
  const unread = ids.some((id) => tiles.tileOf(id).status === 'failed')
  const line = { color: colors.foreground, fontSize: typography.size.md, padding: spacing.sm }
  const quiet = { ...line, color: colors.foregroundMuted }
  return (
    <View>
      {widgets.length === 0 ? <Text style={quiet}>{text('dashboardsApp.emptyPage')}</Text> : null}
      {widgets.map((widget) => (
        <Text key={widget.id} numberOfLines={1} style={line}>
          {widgetNameOf(widget, {
            addonName: () => undefined,
            autoName: () => undefined,
            kindName: (widgetId) => text(`dashboardsApp.widget.${widgetId}`),
            deviceName: (deviceId) => {
              const read = tiles.tileOf(deviceId)
              if (read.status === 'ok') return read.tile.name
              return read.status === 'pending' ? text('dashboardsApp.loadingName') : undefined
            },
            unknown: text('dashboardsApp.widget.unknown'),
            device: text('dashboardsApp.device'),
          })}
        </Text>
      ))}
      {unread ? <Text style={quiet}>{text('dashboardsApp.namesFailed')}</Text> : null}
    </View>
  )
}
