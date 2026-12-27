/**
 * use-who-sheet — behind "who answers", while a yes stands to send the data of the home to a service online
 * (planning#1665): what is sent, how long the yes holds, and the way to take it back.
 */
import { SheetHeader, SheetModal, useKitTheme, useNotice } from '@dominevo/viewer-kit'
import React, { useState } from 'react'
import { Platform, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Button } from './kit-parts.js'
import { MESSAGE_TEXT, RADIUS, SPACING } from './tokens.js'
import { useChatText } from './use-chat-text.js'
import type { HomeConsentView } from './use-home-consent.js'

export interface WhoSheet {
  readonly open: () => void
  readonly sheet: React.JSX.Element
}

export function useWhoSheet(
  { consent, takeBack }: HomeConsentView,
  openSettings: () => void,
): WhoSheet {
  const { colors } = useKitTheme()
  const text = useChatText()
  const notice = useNotice()
  const insets = useSafeAreaInsets()
  const [shown, setShown] = useState(false)
  const [busy, setBusy] = useState(false)
  const close = (): void => setShown(false)
  const service = consent?.destination.provider ?? text('chat.home.online')
  const title = text('chat.home.given.title')
  const back = async (): Promise<void> => {
    setBusy(true)
    const heard = await takeBack()
    setBusy(false)
    if (heard) close()
    else notice({ title: text('chat.home.given.failed') })
  }
  const paragraph = [MESSAGE_TEXT, { color: colors.foreground }]
  return {
    open: () => setShown(true),
    sheet: (
      <SheetModal
        testID="chat-who-sheet"
        visible={shown && consent?.allowed === true}
        dialogLabel={title}
        onClose={close}
        sheetStyle={[
          styles.sheet,
          { backgroundColor: colors.background, paddingBottom: insets.bottom + SPACING.xl },
        ]}
      >
        <SheetHeader title={title} onClose={close} />
        <Text style={paragraph}>{text('chat.home.given.message', { service })}</Text>
        <Text style={paragraph}>{text('chat.home.given.until')}</Text>
        <View style={styles.actions}>
          {/* A browser has no model of its own: there is no choice to open. */}
          {Platform.OS === 'web' ? null : (
            <Button
              testID="chat-who-settings"
              kind="secondary"
              size="lg"
              grow
              label={text('chat.settings')}
              onPress={() => {
                close()
                openSettings()
              }}
            />
          )}
          <Button
            testID="chat-who-take-back"
            kind="secondary"
            size="lg"
            grow
            busy={busy}
            label={text('chat.home.given.takeBack')}
            onPress={() => void back()}
          />
        </View>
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
  actions: { flexDirection: 'row', gap: SPACING.lg },
})
