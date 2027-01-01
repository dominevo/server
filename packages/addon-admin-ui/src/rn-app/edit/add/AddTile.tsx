/** The dashed tile under a section while the page is arranged: it opens what adds to that section. */
import { Icon, useKitTheme } from '@dominevo/viewer-kit'
import type { ReactElement } from 'react'
import { Pressable, Text } from 'react-native'
import { useWords } from '../../words'

interface AddTileProps {
  /** The title of the section; empty for one without. */
  readonly section: string
  readonly left: number
  readonly top: number
  readonly width: number
  readonly height: number
  readonly onPress: () => void
  readonly testID: string
}

export function AddTile(props: AddTileProps): ReactElement {
  const { section, left, top, width, height, onPress, testID } = props
  const { colors, spacing, radius, typography } = useKitTheme()
  const text = useWords()
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={
        section === ''
          ? text('dashboardsApp.add.open')
          : text('dashboardsApp.add.openTo', { section })
      }
      onPress={onPress}
      style={{
        position: 'absolute',
        left,
        top,
        width,
        height,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: spacing.sm,
        borderWidth: 1.5,
        borderStyle: 'dashed',
        borderColor: colors.foregroundSubtle,
        borderRadius: radius.tile ?? radius.xl,
      }}
    >
      <Icon name="plus" size={18} color={colors.foregroundMuted} />
      <Text
        style={{
          color: colors.foregroundMuted,
          fontSize: typography.size.md,
          fontWeight: typography.weight.medium,
        }}
      >
        {text('dashboardsApp.add.open')}
      </Text>
    </Pressable>
  )
}
