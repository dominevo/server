/**
 * ChatScreen — the one screen of the Chat app (planning#1563): who answers, the conversation, the field. Drawn as
 * approved by the operator; the bar, the consent sheet and the settings are the shell's.
 */
import { KitScreenScroll, ScreenToolbar, useConfirm, useKitTheme } from '@dominevo/viewer-kit'
import React, { useRef } from 'react'
import { StyleSheet, type TextInputHandle, View, type ViewHandle } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Composer } from './Composer.js'
import { NewChat } from './NewChat.js'
import { SpokenStatus } from './SpokenStatus.js'
import { COLUMN_WIDTH, SCREEN_GUTTER, SPACING } from './tokens.js'
import { Transcript } from './Transcript.js'
import { useAnswerMenu } from './use-answer-menu.js'
import { useChatSession } from './use-chat-session.js'
import { useChatText } from './use-chat-text.js'
import { useFollow } from './use-follow.js'
import { useKeyboardOverlap } from './use-keyboard-overlap.js'
import { WhoAnswers } from './WhoAnswers.js'

export function ChatScreen(): React.JSX.Element {
  const { colors } = useKitTheme()
  const text = useChatText()
  const confirm = useConfirm()
  const insets = useSafeAreaInsets()
  const view = useChatSession()
  const { state, session, answerer } = view
  const root = useRef<ViewHandle | null>(null)
  const input = useRef<TextInputHandle | null>(null)
  const keyboard = useKeyboardOverlap(root)
  const follow = useFollow()

  const redo = (): void => {
    follow.resume()
    session.redo()
  }
  const menu = useAnswerMenu(state, redo)
  const renew = async (): Promise<void> => {
    if (session.state().run !== null) {
      const sure = await confirm({
        title: text('chat.newConfirm.title'),
        message: text('chat.newConfirm.message'),
        confirmLabel: text('chat.newConfirm.confirm'),
      })
      if (!sure) return
    }
    session.renew()
  }
  const send = (): void => {
    follow.resume()
    session.send()
  }
  const pick = (suggestion: string): void => {
    session.type(suggestion)
    input.current?.focus()
  }

  const fresh = state.exchanges.length === 0
  const loading = answerer.kind === 'checking'
  const nobody = answerer.kind === 'none' || view.late
  const canSend = answerer.kind === 'ready' && !state.asking && state.draft.trim() !== ''
  const paddingBottom = Math.max(keyboard, insets.bottom) + SPACING.lg

  return (
    <View
      ref={root}
      testID="chat"
      style={[styles.root, { backgroundColor: colors.background, paddingBottom }]}
    >
      <ScreenToolbar
        title={text('chat.title')}
        actions={
          fresh
            ? []
            : [{ id: 'new', icon: 'plus', label: text('chat.new'), onPress: () => void renew() }]
        }
      />
      <WhoAnswers view={view} />
      <KitScreenScroll
        ref={follow.ref}
        testID="chat-scroll"
        style={styles.scroll}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        scrollEventThrottle={16}
        onScroll={follow.onScroll}
        onContentSizeChange={follow.onResize}
        onLayout={follow.onResize}
      >
        {fresh ? null : (
          <Transcript
            state={state}
            onRedo={redo}
            onSettings={view.openSettings}
            onMenu={menu.open}
            onCopy={menu.copy}
          />
        )}
        {fresh && !nobody ? <NewChat loading={loading} onPick={pick} /> : null}
      </KitScreenScroll>
      <View style={styles.composer}>
        <Composer
          ref={input}
          draft={state.draft}
          notice={state.notice}
          writing={state.run !== null}
          canSend={canSend}
          onType={session.type}
          onSend={send}
          onStop={session.stop}
        />
      </View>
      <SpokenStatus state={state} />
      {menu.sheet}
    </View>
  )
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  scroll: { flex: 1 },
  content: {
    flexGrow: 1,
    width: '100%',
    maxWidth: COLUMN_WIDTH,
    alignSelf: 'center',
    paddingHorizontal: SCREEN_GUTTER,
    paddingTop: SPACING.sm,
    paddingBottom: SPACING.lg,
  },
  composer: {
    width: '100%',
    maxWidth: COLUMN_WIDTH,
    alignSelf: 'center',
    paddingHorizontal: SCREEN_GUTTER,
  },
})
