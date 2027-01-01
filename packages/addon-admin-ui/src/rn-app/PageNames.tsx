/**
 * The pages of the open dashboard as names on top, on one line that scrolls. The current name opens
 * the person's dashboards, where there are dashboards to open; while the dashboard is arranged the
 * names only change the page, and `end` stands where the pencil was.
 */
import { useKitTheme } from '@dominevo/viewer-kit'
import type { ReactElement, ReactNode } from 'react'
import { Pressable, ScrollView, Text, View } from 'react-native'
import { SheetIconButton } from './kit-parts'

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
  /** Absent, the current name does nothing. */
  readonly onOpenDashboards?: (() => void) | undefined
  /** What the current name says besides itself: that a press on it opens the dashboards. */
  readonly opensLabel?: string | undefined
  /** Arranges the open dashboard; absent for a person who may not change it, and on a viewer that cannot. */
  readonly onEdit?: (() => void) | undefined
  readonly editLabel?: string | undefined
  /** After the names, in the place of the pencil. */
  readonly end?: ReactNode
}

export function PageNames({
  pages,
  chosenId,
  onChoose,
  onOpenDashboards,
  opensLabel,
  onEdit,
  editLabel,
  end,
}: PageNamesProps): ReactElement {
  const { colors, spacing, typography } = useKitTheme()
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
      {/* scroll-inset-ok: a horizontal strip */}
      <ScrollView
        horizontal
        style={{ flex: 1 }}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ paddingHorizontal: spacing.xl, gap: spacing.xl }}
      >
        {pages.map(({ id, title }) => (
          <Pressable
            key={id}
            accessibilityRole="tab"
            accessibilityLabel={
              id === chosenId && opensLabel !== undefined ? `${title}, ${opensLabel}` : title
            }
            accessibilityState={{ selected: id === chosenId }}
            onPress={() => (id === chosenId ? onOpenDashboards?.() : onChoose(id))}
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
      {onEdit && editLabel !== undefined ? (
        <View style={{ paddingRight: spacing.lg }}>
          <SheetIconButton
            icon="pencil"
            label={editLabel}
            onPress={onEdit}
            testID="edit-dashboard"
          />
        </View>
      ) : null}
      {end}
    </View>
  )
}
