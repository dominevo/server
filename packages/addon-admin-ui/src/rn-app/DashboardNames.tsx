/** The dashboards as names on top, on one line that scrolls. */
import { useKitTheme } from '@dominevo/viewer-kit'
import type { ReactElement } from 'react'
import { Pressable, ScrollView, Text, View } from 'react-native'
import type { DashboardSummary } from '../dashboards/data/port'

/** A very long name is cut, so the next one can be seen. */
const NAME_MAX_WIDTH = 240

interface DashboardNamesProps {
  readonly dashboards: readonly DashboardSummary[]
  readonly chosenId: string
  readonly onChoose: (id: string) => void
}

export function DashboardNames({
  dashboards,
  chosenId,
  onChoose,
}: DashboardNamesProps): ReactElement {
  const { colors, spacing, typography } = useKitTheme()
  return (
    <View>
      {/* scroll-inset-ok: a horizontal strip */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ paddingHorizontal: spacing.lg, gap: spacing.lg }}
      >
        {dashboards.map(({ id, title }) => (
          <Pressable
            key={id}
            accessibilityRole="tab"
            accessibilityState={{ selected: id === chosenId }}
            onPress={() => onChoose(id)}
            style={{ paddingVertical: spacing.md, maxWidth: NAME_MAX_WIDTH }}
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
