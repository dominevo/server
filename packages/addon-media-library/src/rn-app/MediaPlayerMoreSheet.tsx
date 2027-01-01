/**
 * MediaPlayerMoreSheet — what the three dots of a touch screen open: the speed, the sleep timer,
 * the lock, the chapters and the details of what plays. Each row says what is chosen now; a touch
 * opens that choice, or does the thing.
 */
import React from 'react'
import { StyleSheet, Text } from 'react-native'
import { Icon, MenuRow, PickerSheet, useKitTheme } from '@dominevo/viewer-kit'
import { SheetCloseButton } from './components/SheetCloseButton.js'
import type { PlayerAction } from './MediaPlayerControls.js'
import { TYPOGRAPHY } from './media-tokens.js'
import { useMediaT } from './use-media-t.js'

export interface MediaPlayerMoreSheetProps {
  readonly actions: readonly PlayerAction[]
  readonly onClose: () => void
}

export function MediaPlayerMoreSheet({
  actions,
  onClose,
}: MediaPlayerMoreSheetProps): React.JSX.Element {
  const t = useMediaT()
  const { colors } = useKitTheme()
  return (
    <PickerSheet
      title={t('media.player.more')}
      testID="media-more-sheet"
      onClose={onClose}
      headerRight={<SheetCloseButton onPress={onClose} />}
    >
      {actions.map((action) => (
        <MenuRow
          key={action.id}
          label={action.label}
          icon={action.icon ?? VALUE_ICON}
          testID={`media-more-${action.id}`}
          trailing={
            action.value === undefined || action.value === '' ? (
              OPENS.has(action.id) ? (
                <Icon name="chevron-right" size={18} color={colors.foregroundMuted} />
              ) : null
            ) : (
              <Text style={[styles.value, { color: colors.foregroundMuted }]}>{action.value}</Text>
            )
          }
          onPress={action.onPress}
        />
      ))}
    </PickerSheet>
  )
}

/** In a row of buttons the speed is drawn as its value; in a list it needs a glyph like its neighbours. */
const VALUE_ICON = 'gauge'
/** The rows that open another sheet; the others act where they stand. */
const OPENS: ReadonlySet<string> = new Set(['details', 'chapters'])

const styles = StyleSheet.create({
  value: { fontSize: TYPOGRAPHY.size.md },
})
