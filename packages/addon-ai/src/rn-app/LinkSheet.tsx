/** LinkSheet — where a link of an answer really goes, before it opens: the words of a link may say anything. */
import { SheetHeader, SheetModal, useKitTheme } from '@dominevo/viewer-kit'
import React from 'react'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Button } from './kit-parts.js'
import { hostOf } from './markup/href.js'
import { MESSAGE_TEXT, RADIUS, SPACING, TYPOGRAPHY } from './tokens.js'
import { useChatText } from './use-chat-text.js'

export interface LinkSheetProps {
  readonly visible: boolean
  readonly href: string
  readonly onClose: () => void
  readonly onCopy: () => void
  readonly onOpen: () => void
}

export function LinkSheet(props: LinkSheetProps): React.JSX.Element {
  const { visible, href, onClose, onCopy, onOpen } = props
  const { colors } = useKitTheme()
  const text = useChatText()
  const insets = useSafeAreaInsets()
  const title = text('chat.link.title')
  const muted = [styles.small, { color: colors.foregroundMuted }]
  return (
    <SheetModal
      testID="chat-link"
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
        <Text testID="chat-link-host" style={[styles.host, { color: colors.foreground }]}>
          {hostOf(href)}
        </Text>
        {/* scroll-inset-ok: a very long address, inside its card */}
        <ScrollView style={styles.address}>
          <Text testID="chat-link-address" selectable style={muted}>
            {href}
          </Text>
        </ScrollView>
      </View>
      <Text style={[...muted, styles.note]}>{text('chat.link.note')}</Text>
      <View style={styles.buttons}>
        <Button
          testID="chat-link-copy"
          kind="secondary"
          size="lg"
          grow
          label={text('chat.link.copy')}
          onPress={onCopy}
        />
        <Button
          testID="chat-link-open"
          size="lg"
          grow
          label={text('chat.link.open')}
          onPress={onOpen}
        />
      </View>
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
  card: {
    borderWidth: 1,
    borderRadius: RADIUS.lg,
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.lg,
  },
  host: { ...MESSAGE_TEXT, fontWeight: TYPOGRAPHY.weight.medium },
  small: { fontSize: TYPOGRAPHY.size.sm, lineHeight: SPACING.xl + SPACING.xs },
  address: { flexGrow: 0, maxHeight: 160 },
  note: { paddingHorizontal: SPACING.xs },
  buttons: { flexDirection: 'row', gap: SPACING.md },
})
