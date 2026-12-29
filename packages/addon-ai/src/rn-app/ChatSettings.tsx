/**
 * ChatSettings — the settings of the Chat app, over the chat, which stays as it is under them (planning#1665): who
 * answers the new chats, and who may be sent the data of the home.
 */
import { KitScreenScroll, ScreenToolbar, useHostBack, useKitTheme } from '@dominevo/viewer-kit'
import React from 'react'
import { StyleSheet, View } from 'react-native'
import { HomeYesRow } from './HomeYesRow.js'
import { COLUMN_WIDTH, SCREEN_GUTTER, SPACING } from './tokens.js'
import { UsualRow } from './UsualRow.js'
import type { ChatView } from './use-chat-session.js'
import { useChatText } from './use-chat-text.js'

export interface ChatSettingsProps {
  readonly view: ChatView
  readonly onClose: () => void
}

export function ChatSettings({ view, onClose }: ChatSettingsProps): React.JSX.Element {
  const { colors } = useKitTheme()
  const text = useChatText()
  const { choices, usual, home, availabilityOf } = view
  // A model that is gone can be left here too. Where nobody can be picked there is no row.
  const chosen = usual.choice !== null && usual.choice.chat !== 'auto'
  const usually = choices !== null || chosen
  useHostBack(() => {
    onClose()
    return true
  })
  return (
    <View testID="chat-settings" style={[styles.root, { backgroundColor: colors.background }]}>
      <ScreenToolbar
        title={text(usually ? 'chat.usual.title' : 'chat.settings.title')}
        onBack={onClose}
        actions={[]}
      />
      <KitScreenScroll
        testID="chat-settings-scroll"
        style={styles.scroll}
        contentContainerStyle={styles.content}
      >
        {usually ? (
          <UsualRow usual={usual} choices={choices ?? []} availabilityOf={availabilityOf} />
        ) : null}
        <HomeYesRow home={home} />
      </KitScreenScroll>
    </View>
  )
}

const styles = StyleSheet.create({
  root: { position: 'absolute', top: 0, bottom: 0, left: 0, right: 0 },
  scroll: { flex: 1 },
  content: {
    width: '100%',
    maxWidth: COLUMN_WIDTH,
    alignSelf: 'center',
    padding: SCREEN_GUTTER,
    paddingTop: SPACING.lg,
    gap: SPACING.xl,
  },
})
