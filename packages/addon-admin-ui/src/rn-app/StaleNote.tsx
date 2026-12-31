/** What is on screen is from before: said in words, with a way to ask again. */
import { useKitTheme } from '@dominevo/viewer-kit'
import type { ReactElement } from 'react'
import { Pressable, Text, View } from 'react-native'
import { useOnPage } from './page/PageBackground'
import { useWords } from './words'

interface StaleNoteProps {
  readonly onRetry: () => void
}

export function StaleNote({ onRetry }: StaleNoteProps): ReactElement {
  const { colors, spacing, typography } = useKitTheme()
  const onPage = useOnPage()
  const text = useWords()
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: spacing.md,
        paddingHorizontal: spacing.lg,
      }}
    >
      <Text style={{ color: onPage(colors.warning), fontSize: typography.size.sm }}>
        {text('dashboardsApp.stale')}
      </Text>
      <Pressable
        accessibilityRole="button"
        onPress={onRetry}
        style={{ paddingVertical: spacing.sm }}
      >
        <Text style={{ color: onPage(colors.primary), fontSize: typography.size.sm }}>
          {text('dashboardsApp.retry')}
        </Text>
      </Pressable>
    </View>
  )
}
