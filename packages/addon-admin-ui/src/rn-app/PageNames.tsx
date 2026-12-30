/**
 * The pages of the open dashboard as names on top, on one line that scrolls. The current name opens
 * the person's dashboards.
 */
import { useKitTheme } from '@dominevo/viewer-kit'
import type { ReactElement } from 'react'
import { Pressable, ScrollView, Text, View } from 'react-native'

/** A very long name is cut, so the next one can be seen. */
const NAME_MAX_WIDTH = 240

export interface PageName {
  readonly id: string
  readonly title: string
}

interface PageNamesProps {
  readonly pages: readonly PageName[]
  readonly chosenId: string
  readonly onChoose: (id: string) => void
  readonly onOpenDashboards: () => void
  /** What the current name says besides itself: that a press on it opens the dashboards. */
  readonly opensLabel: string
}

export function PageNames({
  pages,
  chosenId,
  onChoose,
  onOpenDashboards,
  opensLabel,
}: PageNamesProps): ReactElement {
  const { colors, spacing, typography } = useKitTheme()
  return (
    <View>
      {/* scroll-inset-ok: a horizontal strip */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ paddingHorizontal: spacing.xl, gap: spacing.xl }}
      >
        {pages.map(({ id, title }) => (
          <Pressable
            key={id}
            accessibilityRole="tab"
            accessibilityLabel={id === chosenId ? `${title}, ${opensLabel}` : title}
            accessibilityState={{ selected: id === chosenId }}
            onPress={() => (id === chosenId ? onOpenDashboards() : onChoose(id))}
            style={{ paddingVertical: spacing.lg, maxWidth: NAME_MAX_WIDTH }}
          >
            <Text
              numberOfLines={1}
              style={{
                color: id === chosenId ? colors.foreground : colors.foregroundMuted,
                fontSize: typography.size.lg,
                fontWeight: id === chosenId ? typography.weight.bold : typography.weight.medium,
              }}
            >
              {title}
            </Text>
          </Pressable>
        ))}
      </ScrollView>
    </View>
  )
}
