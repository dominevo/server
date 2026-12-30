/**
 * ChatScreen — the one screen of the Chat app (planning#1563): who answers, the conversation, the field. Drawn as
 * approved by the operator; the bar, the consent sheet and the settings are the shell's.
 */
import { KitScreenScroll, ScreenToolbar, useConfirm, useKitTheme } from '@dominevo/viewer-kit'
import React, { useMemo, useRef, useState } from 'react'
import { StyleSheet, View, type ViewHandle } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import type { AnswerStep } from './Answer.js'
import { ChatSettings } from './ChatSettings.js'
import { Composer } from './Composer.js'
import { canRedo } from './chat-model.js'
import { noticeNote } from './chat-notes.js'
import { namesOf } from './home-names.js'
import { useDateLocale } from './kit-parts.js'
import { MarkupActionsContext } from './markup/markup-actions.js'
import { NewChat } from './NewChat.js'
import { unsavedNote } from './past/chat-words.js'
import { SpokenStatus } from './SpokenStatus.js'
import { TablePage } from './TablePage.js'
import { Transcript } from './Transcript.js'
import { COLUMN_WIDTH, SCREEN_GUTTER, SPACING } from './tokens.js'
import { useAddPhotos } from './use-add-photos.js'
import { useAnswerMenu } from './use-answer-menu.js'
import { useAnswerPages } from './use-answer-pages.js'
import { CameraPicturesProvider } from './use-camera-pictures.js'
import { useChatSession } from './use-chat-session.js'
import { useChatText } from './use-chat-text.js'
import { useFollow } from './use-follow.js'
import { HomeSwitchesContext, useHomeSwitches } from './use-home-switches.js'
import { useKeyboardOverlap } from './use-keyboard-overlap.js'
import { useLooksSheet } from './use-looks-sheet.js'
import { CanPickContext, notePlace } from './use-note-place.js'
import { usePastPage } from './use-past-page.js'
import { usePassed } from './use-passed.js'
import { useStable } from './use-stable.js'
import { PhotoViewsContext, usePhotoViews } from './use-photo-views.js'
import { usePickSheet } from './use-pick-sheet.js'
import { WhoAnswers } from './WhoAnswers.js'

/**
 * A phone keeps what is read where it is when earlier messages come in above, after their layout: Android runs a
 * `scrollTo` of ours before it. From the second piece on, as the first may be the button that brings them.
 */
const KEEP_PLACE = { minIndexForVisible: 1 }

interface OpenSettings {
  /** Of which chat: when it goes with its person, they go too. */
  readonly chatId: number
  /** The account they were opened at. */
  readonly account: string | null
}

export function ChatScreen(): React.JSX.Element {
  const { colors } = useKitTheme()
  const text = useChatText()
  const confirm = useConfirm()
  const insets = useSafeAreaInsets()
  const locale = useDateLocale()
  const view = useChatSession((services) => {
    const marked = services.filter(({ usesYourData }) => usesYourData)
    return confirm({
      title: text('chat.home.title'),
      message: [
        text('chat.home.message', { service: namesOf(text, services) }),
        ...(marked.length > 0
          ? [text('chat.home.marked', { service: namesOf(text, marked) })]
          : []),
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
  const picking = usePickSheet(view)
  const canPick = picking.open !== null
  const adding = useAddPhotos(view)
  const shownPhotos = useMemo(
    () => [...state.photos, ...state.exchanges.flatMap(({ photos }) => photos)],
    [state.photos, state.exchanges],
  )
  const past = usePastPage(session, view.past, follow.resume)
  const photoViews = usePhotoViews({
    kit: view.photos,
    shown: shownPhotos,
    unkept: past.unkept,
    onLost: session.lost,
  })
  const step = useStable((to: AnswerStep) => {
    if (to === 'who' && picking.open !== null) picking.open()
    else if (to === 'account') openAccount(null)
    else view.openSettings()
  })
  const [settings, setSettings] = useState<OpenSettings | null>(null)
  const inSettings = settings?.chatId === state.chatId
  const openAccount = (account: string | null): void =>
    setSettings({ chatId: state.chatId, account })
  const { show } = past
  const covered = past.page !== null || inSettings
  const send = (): void => {
    follow.resume()
    session.send()
  }

  const said = state.notice
  usePassed(said?.kind === 'kept' && said.end.kind === 'failed' ? said.end.limit : null)
  const unsaved = past.problem === null ? null : unsavedNote(past.problem)
  const notice =
    said === null ? unsaved : noticeNote(said, answerer, Date.now(), locale, notePlace(canPick))
  const fresh = state.exchanges.length === 0
  const nobody = answerer.kind === 'none' || view.late
  const written = state.draft.trim() !== '' || state.photos.length > 0
  const canSend = answerer.kind === 'ready' && !state.asking && !adding.adding && written
  const paddingBottom = Math.max(keyboard, insets.bottom) + SPACING.lg

  return (
    <CanPickContext value={canPick}>
      <PhotoViewsContext value={photoViews}>
        <View
          ref={root}
          testID="chat"
          style={[styles.root, { backgroundColor: colors.background, paddingBottom }]}
        >
          {covered ? null : pages.table === null ? (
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
                {
                  id: 'app-settings',
                  icon: 'settings',
                  label: text('chat.settings.title'),
                  onPress: () => openAccount(null),
                },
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
          {/* Under the list of the chats, and the settings, this one keeps its place, and is not read. */}
          <View aria-hidden={covered} style={styles.body}>
            {/* Under an opened table the chat keeps its place, and is not read. */}
            <View aria-hidden={pages.table !== null} style={styles.body}>
              <WhoAnswers view={view} onPick={picking.open} onAccount={openAccount} />
              <KitScreenScroll
                ref={follow.ref}
                testID="chat-scroll"
                style={styles.scroll}
                contentContainerStyle={styles.content}
                keyboardShouldPersistTaps="handled"
                keyboardDismissMode="on-drag"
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
                          onStep={step}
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
                  photos={state.photos}
                  adding={adding.adding}
                  onAdd={adding.open}
                  addDisabled={adding.disabled}
                  onRemovePhoto={session.detach}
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
          {picking.sheet}
          {adding.sheet}
          {inSettings ? (
            <ChatSettings
              view={view}
              account={settings.account}
              onClose={() => setSettings(null)}
            />
          ) : null}
        </View>
      </PhotoViewsContext>
    </CanPickContext>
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
