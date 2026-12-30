/** The grid of one page: the sections where the layout puts them, each widget in its cells. */
import type { DashboardPage, PageLayout } from '@dominevo/types/client'
import { useKitTheme } from '@dominevo/viewer-kit'
import { type ReactElement, type ReactNode, useMemo } from 'react'
import { Text, useWindowDimensions, View } from 'react-native'
import { placePage, TITLE_SCALE } from './place'

interface PageGridProps {
  readonly page: DashboardPage
  readonly layout: PageLayout
  readonly columns: number
  readonly width: number
  readonly renderWidget: (id: string, w: number, h: number) => ReactNode
}

export function PageGrid({
  page,
  layout,
  columns,
  width,
  renderWidget,
}: PageGridProps): ReactElement {
  const { colors, typography } = useKitTheme()
  const { fontScale } = useWindowDimensions()
  const titles = useMemo(
    () => new Map(page.sections.map((section) => [section.id, section.title.trim()] as const)),
    [page],
  )
  const placed = useMemo(
    () =>
      placePage(layout, {
        columns,
        width,
        fontScale,
        titled: (id) => (titles.get(id) ?? '') !== '',
      }),
    [layout, columns, width, fontScale, titles],
  )
  return (
    <View style={{ height: placed.height }}>
      {placed.sections.map((section) => (
        <View
          key={section.id}
          style={{
            position: 'absolute',
            left: section.left,
            top: section.top,
            width: section.width,
            height: section.height,
          }}
        >
          {section.titleHeight === 0 ? null : (
            <Text
              accessibilityRole="header"
              numberOfLines={1}
              maxFontSizeMultiplier={TITLE_SCALE}
              style={{
                color: colors.foregroundMuted,
                fontSize: typography.size.md,
                fontWeight: typography.weight.bold,
              }}
            >
              {titles.get(section.id)}
            </Text>
          )}
          {section.widgets.map((one) => (
            <View
              key={one.id}
              testID={`cell-${one.id}`}
              style={{
                position: 'absolute',
                left: one.left,
                top: one.top,
                width: one.width,
                height: one.height,
              }}
            >
              {renderWidget(one.id, one.w, one.h)}
            </View>
          ))}
        </View>
      ))}
    </View>
  )
}
