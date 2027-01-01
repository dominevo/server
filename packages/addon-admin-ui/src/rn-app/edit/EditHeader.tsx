/**
 * The top of a dashboard being arranged: the page's name, Discard, and Done, which saves. With more
 * pages than one their names stand there as they do when the dashboard is looked at, and a press on
 * one shows that page: the draft is the whole dashboard's, so nothing of it is lost.
 */
import { useKitTheme } from '@dominevo/viewer-kit'
import type { ReactElement } from 'react'
import { ActivityIndicator, Pressable, Text, View } from 'react-native'
import { type PageName, PageNames } from '../PageNames'
import { useWords } from '../words'

/** A finger needs this much to land on a word. */
const HIT = 44

interface EditHeaderProps {
  readonly title: string
  readonly saving: boolean
  readonly onDiscard: () => void
  readonly onDone: () => void
  /** The pages to go between; absent where there is one, and while something is done to one tile. */
  readonly pages?: PageNavigation | undefined
}

export interface PageNavigation {
  readonly names: readonly PageName[]
  readonly chosenId: string
  readonly onChoose: (id: string) => void
}

export function EditHeader(props: EditHeaderProps): ReactElement {
  const { title, saving, onDiscard, onDone, pages } = props
  const { colors, spacing, typography } = useKitTheme()
  const text = useWords()
  const word = { fontSize: typography.size.lg, fontWeight: typography.weight.bold }
  const buttons = (
    <>
      <Pressable
        accessibilityRole="button"
        disabled={saving}
        onPress={onDiscard}
        style={{ minHeight: HIT, justifyContent: 'center' }}
      >
        <Text style={{ ...word, color: colors.foregroundMuted }}>
          {text('dashboardsApp.edit.discard')}
        </Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ disabled: saving }}
        disabled={saving}
        onPress={onDone}
        style={{ minHeight: HIT, minWidth: HIT, alignItems: 'flex-end', justifyContent: 'center' }}
      >
        {saving ? (
          <ActivityIndicator color={colors.primary} />
        ) : (
          <Text style={{ ...word, color: colors.primary }}>{text('dashboardsApp.edit.done')}</Text>
        )}
      </Pressable>
    </>
  )
  if (pages) {
    return (
      <PageNames
        pages={pages.names}
        chosenId={pages.chosenId}
        onChoose={pages.onChoose}
        end={
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: spacing.lg,
              paddingRight: spacing.xl,
            }}
          >
            {buttons}
          </View>
        }
      />
    )
  }
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: spacing.lg,
        paddingHorizontal: spacing.xl,
        minHeight: HIT,
      }}
    >
      <Text
        accessibilityRole="header"
        numberOfLines={1}
        style={{ ...word, flex: 1, color: colors.foreground }}
      >
        {title}
      </Text>
      {buttons}
    </View>
  )
}
