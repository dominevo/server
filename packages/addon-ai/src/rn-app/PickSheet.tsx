/** PickSheet — "who answers", for one chat or for the new ones: the list, and a line that says what it holds for. */
import { SheetHeader, SheetModal, useKitTheme } from '@dominevo/viewer-kit'
import React from 'react'
import { ScrollView, StyleSheet, Text } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import type { ChatPick, PickOption } from './chat-pick.js'
import type { AutomaticOrder } from './pick-words.js'
import { PickRows } from './PickRows.js'
import { RADIUS, SPACING, TYPOGRAPHY } from './tokens.js'

export interface PickSheetProps {
  readonly testID: string
  readonly visible: boolean
  readonly title: string
  readonly note: string
  readonly options: readonly PickOption[]
  readonly automatic: AutomaticOrder
  readonly onClose: () => void
  /** Another one than now. */
  readonly onPick: (pick: ChatPick) => void
}

export function PickSheet(props: PickSheetProps): React.JSX.Element {
  const { testID, visible, title, note, options, automatic, onClose, onPick } = props
  const { colors } = useKitTheme()
  const insets = useSafeAreaInsets()
  return (
    <SheetModal
      testID={testID}
      visible={visible}
      dialogLabel={title}
      onClose={onClose}
      sheetStyle={[
        styles.sheet,
        { backgroundColor: colors.background, paddingBottom: insets.bottom + SPACING.xl },
      ]}
    >
      <SheetHeader title={title} onClose={onClose} />
      {/* scroll-inset-ok: the sheet keeps clear of the edge itself */}
      <ScrollView style={styles.list} contentContainerStyle={styles.content}>
        <PickRows
          options={options}
          automatic={automatic}
          label={title}
          onPick={({ pick, picked }) => {
            onClose()
            if (!picked) onPick(pick)
          }}
        />
      </ScrollView>
      <Text style={[styles.note, { color: colors.foregroundMuted }]}>{note}</Text>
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
  list: { flexGrow: 0, maxHeight: 420 },
  content: { gap: SPACING.lg },
  note: {
    fontSize: TYPOGRAPHY.size.sm,
    lineHeight: SPACING.xl,
    paddingHorizontal: SPACING.xs,
  },
})
