/** The small pieces tiles share: the two lines of words, the head of a large tile, what trails a row. */
import type { ReactElement } from 'react'
import { ActivityIndicator, Pressable, Text, View } from 'react-native'
import { useTileLook } from './look'
import type { TileState } from './types'

interface TitleRowProps {
  readonly title: string
  /** Said at the far end of the head. */
  readonly note?: string
  readonly noteColor?: string
}

export function TitleRow({ title, note, noteColor }: TitleRowProps): ReactElement {
  const { colors, spacing, typography } = useTileLook()
  const words = { fontSize: typography.size.md, fontWeight: typography.weight.medium }
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: spacing.md }}>
      <Text numberOfLines={1} style={{ ...words, color: colors.foregroundMuted, flexShrink: 1 }}>
        {title}
      </Text>
      {note === undefined ? null : (
        <Text numberOfLines={1} style={{ ...words, color: noteColor ?? colors.foregroundMuted }}>
          {note}
        </Text>
      )}
    </View>
  )
}

interface SmallButtonProps {
  readonly label: string
  readonly onPress: () => void
}

/** A word to press inside a tile: retry, check again. */
export function SmallButton({ label, onPress }: SmallButtonProps): ReactElement {
  const { colors, radius, spacing, typography } = useTileLook()
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      hitSlop={spacing.md}
      style={{
        backgroundColor: colors.surfaceHover,
        borderRadius: radius.pill,
        paddingHorizontal: spacing.lg,
        paddingVertical: spacing.md,
      }}
    >
      <Text
        numberOfLines={1}
        style={{
          color: colors.foreground,
          fontSize: typography.size.sm,
          fontWeight: typography.weight.bold,
        }}
      >
        {label}
      </Text>
    </Pressable>
  )
}

interface TrailingProps {
  readonly state: TileState
  readonly retryLabel?: string
  readonly onRetry?: () => void
}

export function Trailing({ state, retryLabel, onRetry }: TrailingProps): ReactElement | null {
  const { colors } = useTileLook()
  if (state.status === 'running') return <ActivityIndicator color={colors.foregroundMuted} />
  const troubled = state.status === 'failed' || state.status === 'unsure'
  if (!troubled || state.readOnly === true) return null
  return retryLabel !== undefined && onRetry ? (
    <SmallButton label={retryLabel} onPress={onRetry} />
  ) : null
}
