/**
 * use-looks-sheet — the list of what was looked at in the home for one answer. It holds the id of the answer, never
 * the list: an answer that is gone (a new chat, another person) closes the sheet and leaves nothing on it.
 */
import { SheetHeader, SheetModal, useKitTheme } from '@dominevo/viewer-kit'
import React, { useCallback, useState } from 'react'
import { ScrollView, StyleSheet, Text } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import type { ChatState } from './chat-model.js'
import { functionIcon, functionName, lookDetail } from './home-words.js'
import { RowCard } from './RowCard.js'
import { RADIUS, SPACING, TYPOGRAPHY } from './tokens.js'
import { useChatText } from './use-chat-text.js'

export interface LooksSheet {
  /** Never changes. */
  readonly open: (exchangeId: number) => void
  readonly sheet: React.JSX.Element
}

export function useLooksSheet(state: ChatState): LooksSheet {
  const { colors } = useKitTheme()
  const text = useChatText()
  const insets = useSafeAreaInsets()
  // The id stays while the sheet closes, so its rows do not change under the animation.
  const [shown, setShown] = useState<{ readonly id: number; readonly open: boolean } | null>(null)
  const open = useCallback((id: number) => setShown({ id, open: true }), [])
  const close = (): void => setShown((now) => (now === null ? null : { ...now, open: false }))
  const exchange = state.exchanges.find(({ id }) => id === shown?.id)
  const looks = (exchange?.looks ?? []).filter(
    ({ state, proposal }) => state !== 'looking' && proposal === null,
  )
  const title = text('chat.looked.title')
  return {
    open,
    sheet: (
      <SheetModal
        testID="chat-looked-sheet"
        visible={shown?.open === true && looks.length > 0}
        dialogLabel={title}
        onClose={close}
        sheetStyle={[
          styles.sheet,
          { backgroundColor: colors.background, paddingBottom: insets.bottom + SPACING.xl },
        ]}
      >
        <SheetHeader title={title} onClose={close} />
        {/* scroll-inset-ok: the sheet keeps clear of the edge itself */}
        <ScrollView style={styles.list}>
          <RowCard
            testID="chat-looked-list"
            rows={looks.map((look) => ({
              id: look.id,
              icon: functionIcon(look.function),
              title: functionName(text, look.function),
              detail: lookDetail(text, look),
            }))}
          />
        </ScrollView>
        <Text style={[styles.note, { color: colors.foregroundMuted }]}>
          {text('chat.looked.note')}
        </Text>
      </SheetModal>
    ),
  }
}

const styles = StyleSheet.create({
  sheet: {
    padding: SPACING.xl,
    gap: SPACING.lg,
    borderTopLeftRadius: RADIUS.xl,
    borderTopRightRadius: RADIUS.xl,
  },
  list: { flexGrow: 0, maxHeight: 360 },
  note: {
    fontSize: TYPOGRAPHY.size.sm,
    lineHeight: SPACING.xl,
    paddingHorizontal: SPACING.xs,
  },
})
