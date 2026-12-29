/**
 * use-yes-sheet — behind the row of the settings that says who gets the data of the home (planning#1665): what is
 * sent, how long the yes holds, and the way to take it back.
 */
import { SheetHeader, SheetModal, useKitTheme, useNotice } from '@dominevo/viewer-kit'
import React, { useState } from 'react'
import { StyleSheet, Text } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Button } from './kit-parts.js'
import { MESSAGE_TEXT, RADIUS, SPACING } from './tokens.js'
import { useChatText } from './use-chat-text.js'

export interface YesSheet {
  readonly open: () => void
  readonly sheet: React.JSX.Element
}

/** `services`: their names, in words. `null`: none of those the hub offers now has a yes; one it does not may. */
export function useYesSheet(services: string | null, takeBack: () => Promise<boolean>): YesSheet {
  const { colors } = useKitTheme()
  const text = useChatText()
  const notice = useNotice()
  const insets = useSafeAreaInsets()
  const [shown, setShown] = useState(false)
  const [busy, setBusy] = useState(false)
  const close = (): void => setShown(false)
  const title = text('chat.home.given.title')
  const back = async (): Promise<void> => {
    setBusy(true)
    const heard = await takeBack()
    setBusy(false)
    if (heard) close()
    // Without a yes that is known, nobody can say that one still holds.
    else
      notice({
        title: text(services === null ? 'chat.home.given.unheard' : 'chat.home.given.failed'),
      })
  }
  const paragraph = [MESSAGE_TEXT, { color: colors.foreground }]
  return {
    open: () => setShown(true),
    sheet: (
      <SheetModal
        testID="chat-yes-sheet"
        visible={shown}
        dialogLabel={title}
        onClose={close}
        sheetStyle={[
          styles.sheet,
          { backgroundColor: colors.background, paddingBottom: insets.bottom + SPACING.xl },
        ]}
      >
        <SheetHeader title={title} onClose={close} />
        {services === null ? null : (
          <>
            <Text style={paragraph}>{text('chat.home.given.message', { service: services })}</Text>
            <Text style={paragraph}>{text('chat.home.given.until')}</Text>
          </>
        )}
        {/* The hub names only what it offers now, and takes back every yes. */}
        <Text style={paragraph}>{text('chat.home.given.others')}</Text>
        <Button
          testID="chat-yes-take-back"
          kind="secondary"
          size="lg"
          busy={busy}
          label={text('chat.home.given.takeBack')}
          onPress={() => void back()}
        />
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
})
