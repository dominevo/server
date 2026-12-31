/** A note as written: its first line large, the rest under it. Plain text, scrolled where long. */
import type { ReactElement } from 'react'
import { Pressable, ScrollView, Text, View } from 'react-native'
import type { GridSize } from '../../dashboards/model/layout'
import { useTileLook } from './look'
import { labelOf } from './rules'
import { TileBox } from './TileBox'

interface NoteTileProps {
  readonly size: GridSize
  readonly title: string
  /** Absent where nothing was written. */
  readonly words: string | undefined
  readonly empty: string
  readonly onPress?: (() => void) | undefined
}

export function NoteTile({ size, title, words, empty, onPress }: NoteTileProps): ReactElement {
  const { colors, spacing, typography } = useTileLook()
  const quiet = { color: colors.foregroundMuted, fontSize: typography.size.sm }
  const [first = '', ...rest] = (words ?? '').split('\n')
  const body = (
    <View>
      {words === undefined ? (
        <Text style={quiet}>{empty}</Text>
      ) : (
        <Text
          style={{
            color: colors.foreground,
            fontSize: typography.size.lg,
            fontWeight: typography.weight.bold,
          }}
        >
          {first}
        </Text>
      )}
      {rest.length === 0 ? null : <Text style={quiet}>{rest.join('\n')}</Text>}
    </View>
  )
  return (
    <TileBox size={size}>
      <View style={{ flex: 1, paddingHorizontal: spacing.lg, paddingTop: spacing.lg }}>
        <Text
          numberOfLines={1}
          style={{
            color: colors.foregroundMuted,
            fontSize: typography.size.md,
            fontWeight: typography.weight.medium,
          }}
        >
          {title}
        </Text>
        {/* scroll-inset-ok: a note bounded by its tile */}
        <ScrollView nestedScrollEnabled contentContainerStyle={{ paddingBottom: spacing.lg }}>
          {onPress ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={labelOf(title, words ?? empty)}
              onPress={onPress}
            >
              {body}
            </Pressable>
          ) : (
            body
          )}
        </ScrollView>
      </View>
    </TileBox>
  )
}
