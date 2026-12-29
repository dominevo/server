/** AddSheet — behind the "+" of the field: from where a photo comes, and how many a chat takes. */
import { MenuRow, SheetHeader, SheetModal, useKitTheme } from '@dominevo/viewer-kit'
import React from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { MOST_PHOTOS, type PhotoSource } from './photo-kit.js'
import { RADIUS, SPACING, TYPOGRAPHY } from './tokens.js'
import { useChatText } from './use-chat-text.js'

const ICONS: Readonly<Record<PhotoSource, string>> = {
  camera: 'camera',
  library: 'image',
  files: 'file-text',
}

export interface AddSheetProps {
  readonly visible: boolean
  readonly sources: readonly PhotoSource[]
  /** The chat has as many as it takes: nothing can be chosen, and the line at the foot says why. */
  readonly full: boolean
  readonly onClose: () => void
  readonly onPick: (source: PhotoSource) => void
}

export function AddSheet(props: AddSheetProps): React.JSX.Element {
  const { visible, sources, full, onClose, onPick } = props
  const { colors } = useKitTheme()
  const text = useChatText()
  const insets = useSafeAreaInsets()
  const title = text('chat.photo.add')
  return (
    <SheetModal
      testID="chat-add-sheet"
      visible={visible}
      dialogLabel={title}
      onClose={onClose}
      sheetStyle={[
        styles.sheet,
        { backgroundColor: colors.background, paddingBottom: insets.bottom + SPACING.xl },
      ]}
    >
      <SheetHeader title={title} onClose={onClose} />
      <View
        style={[
          styles.card,
          { backgroundColor: colors.backgroundElevated, borderColor: colors.border },
        ]}
      >
        {sources.map((source) => (
          <MenuRow
            key={source}
            testID={`chat-add-${source}`}
            icon={ICONS[source]}
            label={text(`chat.photo.from.${source}`)}
            disabled={full}
            onPress={() => onPick(source)}
          />
        ))}
      </View>
      <Text style={[styles.note, { color: full ? colors.foreground : colors.foregroundMuted }]}>
        {text(full ? 'chat.photo.full' : 'chat.photo.most', { max: MOST_PHOTOS })}
      </Text>
    </SheetModal>
  )
}

const styles = StyleSheet.create({
  sheet: {
    padding: SPACING.xl,
    gap: SPACING.lg,
    borderTopLeftRadius: RADIUS.xl,
    borderTopRightRadius: RADIUS.xl,
  },
  card: { borderWidth: 1, borderRadius: RADIUS.lg, overflow: 'hidden' },
  note: {
    fontSize: TYPOGRAPHY.size.sm,
    lineHeight: SPACING.xl,
    paddingHorizontal: SPACING.xs,
  },
})
