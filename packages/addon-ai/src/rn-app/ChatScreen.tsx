/**
 * ChatScreen — the one screen of the Chat app (planning#1563): who answers, the conversation, the field. Drawn as
 * approved by the operator; the bar, the consent sheet and the settings are the shell's.
 */
import { KitScreenScroll, ScreenToolbar, useConfirm, useKitTheme } from '@dominevo/viewer-kit'
import React, { useRef } from 'react'
import { Platform, StyleSheet, View, type ViewHandle } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Composer } from './Composer.js'
import { canRedo } from './chat-model.js'
import { noticeNote } from './chat-notes.js'
import { useDateLocale } from './kit-parts.js'
import { MarkupActionsContext } from './markup/markup-actions.js'
import { NewChat } from './NewChat.js'
import { unsavedNote } from './past/chat-words.js'
import { SpokenStatus } from './SpokenStatus.js'
import { TablePage } from './TablePage.js'
import { Transcript } from './Transcript.js'
import { COLUMN_WIDTH, SCREEN_GUTTER, SPACING } from './tokens.js'
import { useAnswerMenu } from './use-answer-menu.js'
import { useAnswerPages } from './use-answer-pages.js'
import { CameraPicturesProvider } from './use-camera-pictures.js'
import { useChatSession } from './use-chat-session.js'
import { useChatText } from './use-chat-text.js'
import { useFollow } from './use-follow.js'
import { HomeSwitchesContext, useHomeSwitches } from './use-home-switches.js'
import { useKeyboardOverlap } from './use-keyboard-overlap.js'
import { useLooksSheet } from './use-looks-sheet.js'
import { usePastPage } from './use-past-page.js'
import { usePassed } from './use-passed.js'
import { useStable } from './use-stable.js'
import type { HomeDestination } from './home-looks.js'
import { useWhoSheet } from './use-who-sheet.js'
import { WhoAnswers } from './WhoAnswers.js'

/**
 * A phone keeps what is read where it is when earlier messages come in above, after their layout: Android runs a
 * `scrollTo` of ours before it. From the second piece on, as the first may be the button that brings them.
 */
const KEEP_PLACE = { minIndexForVisible: 1 }

export function ChatScreen(): React.JSX.Element {
  const { colors } = useKitTheme()
  const text = useChatText()
  const confirm = useConfirm()
  const insets = useSafeAreaInsets()
  const locale = useDateLocale()
  const namesOf = (services: readonly HomeDestination[]): string =>
    [...new Set(services.map(({ provider }) => provider ?? text('chat.home.online')))].join(', ')
  const view = useChatSession((services) => {
    const marked = services.filter(({ usesYourData }) => usesYourData)
    return confirm({
      title: text('chat.home.title'),
      message: [
        text('chat.home.message', { service: namesOf(services) }),
        ...(marked.length > 0 ? [text('chat.home.marked', { service: namesOf(marked) })] : []),
        text('chat.home.until'),
        text('chat.home.no'),
      ].join('\n\n'),
      confirmLabel: text('chat.home.send'),
      cancelLabel: text('chat.home.keep'),
    })
  })
  const { state, session, answerer } = view
  const switches = useHomeSwitches(state.exchanges)
  const root = useRef<ViewHandle | null>(null)
  const keyboard = useKeyboardOverlap(root)
  const follow = useFollow()

  const redo = useStable(() => {
    follow.resume()
    session.redo()
  })
  const menu = useAnswerMenu(state, session, redo)
  const pages = useAnswerPages(state.chatId)
  const looked = useLooksSheet(state)
  const openMenu = useStable(menu.open)
  const copy = useStable(menu.copy)
  const openSettings = useStable(view.openSettings)
  const who = useWhoSheet(view.homeConsent, openSettings)
  const past = usePastPage(session, view.past, follow.resume)
  const { show } = past
  const send = (): void => {
    follow.resume()
    session.send()
  }

  const said = state.notice
  usePassed(said?.kind === 'kept' && said.end.kind === 'failed' ? said.end.limit : null)
  const unsaved = past.problem === null ? null : unsavedNote(past.problem)
  const notice =
    said === null ? unsaved : noticeNote(said, answerer, Date.now(), locale, Platform.OS === 'web')
  const fresh = state.exchanges.length === 0
  const nobody = answerer.kind === 'none' || view.late
  const canSend = answerer.kind === 'ready' && !state.asking && state.draft.trim() !== ''
  const paddingBottom = Math.max(keyboard, insets.bottom) + SPACING.lg

  return (
    <View
      ref={root}
      testID="chat"
      style={[styles.root, { backgroundColor: colors.background, paddingBottom }]}
    >
      {past.page !== null ? null : pages.table === null ? (
        <ScreenToolbar
          title={text('chat.title')}
          actions={[
            ...(show === null
              ? []
              : [{ id: 'list', icon: 'list', label: text('chat.past.list'), onPress: show }]),
            ...(fresh
              ? []
              : [
                  {
                    id: 'new',
                    icon: 'plus',
                    label: text('chat.new'),
                    onPress: () => void past.renew(),
                  },
                ]),
          ]}
        />
      ) : (
        <ScreenToolbar
          title={text('chat.table.title')}
          onBack={pages.closeTable}
          actions={[
            {
              id: 'copy-table',
              icon: 'copy',
              label: text('chat.table.copy'),
              onPress: pages.copyTable,
            },
          ]}
        />
      )}
      {/* Under the list of the chats this one keeps its place, and is not read. */}
      <View aria-hidden={past.page !== null} style={styles.body}>
        {/* Under an opened table the chat keeps its place, and is not read. */}
        <View aria-hidden={pages.table !== null} style={styles.body}>
          <WhoAnswers view={view} onHome={who.open} />
          <KitScreenScroll
            ref={follow.ref}
            testID="chat-scroll"
            style={styles.scroll}
            contentContainerStyle={styles.content}
            keyboardShouldPersistTaps="handled"
            scrollEventThrottle={16}
            maintainVisibleContentPosition={KEEP_PLACE}
            onScroll={follow.onScroll}
            onContentSizeChange={follow.onResize}
            onLayout={follow.onResize}
          >
            {fresh ? null : (
              <MarkupActionsContext value={pages.actions}>
                <HomeSwitchesContext value={switches}>
                  <CameraPicturesProvider key={state.chatId}>
                    <Transcript
                      exchanges={state.exchanges}
                      redoable={canRedo(state)}
                      onEarlier={follow.shift}
                      onRedo={redo}
                      onSettings={openSettings}
                      onMenu={openMenu}
                      onCopy={copy}
                      onLooks={looked.open}
                      onCard={session.answerCard}
                    />
                  </CameraPicturesProvider>
                </HomeSwitchesContext>
              </MarkupActionsContext>
            )}
            {fresh && !nobody && view.past.kind === 'none' ? <NewChat /> : null}
          </KitScreenScroll>
          <View style={styles.composer}>
            <Composer
              draft={state.draft}
              note={notice}
              writing={state.run !== null}
              canSend={canSend}
              onType={session.type}
              onSend={send}
              onStop={session.stop}
            />
          </View>
        </View>
        {pages.table === null ? null : (
          <MarkupActionsContext value={pages.actions}>
            <TablePage table={pages.table} onClose={pages.closeTable} />
          </MarkupActionsContext>
        )}
      </View>
      <SpokenStatus state={state} notice={notice} />
      {past.page}
      {menu.sheet}
      {pages.linkSheet}
      {looked.sheet}
      {who.sheet}
    </View>
  )
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  body: { flex: 1 },
  scroll: { flex: 1 },
  content: {
    flexGrow: 1,
    width: '100%',
    maxWidth: COLUMN_WIDTH,
    alignSelf: 'center',
    paddingHorizontal: SCREEN_GUTTER,
    paddingTop: SPACING.sm,
    paddingBottom: SPACING.lg,
    gap: SPACING.xl,
  },
  composer: {
    width: '100%',
    maxWidth: COLUMN_WIDTH,
    alignSelf: 'center',
    paddingHorizontal: SCREEN_GUTTER,
  },
})
