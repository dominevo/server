/**
 * PastChats — "Your chats", over the chat, which stays as it is under it (planning#1665). Drawn as approved by the
 * operator; what the toolbar's `⋯` offers is choosing several to delete, and deleting them all.
 */
import {
  DataListRow,
  EmptyState,
  KitScreenScroll,
  ScreenToolbar,
  SearchField,
  Section,
  SkeletonBox,
  useConfirm,
  useHostBack,
  useKitTheme,
  useNotice,
} from '@dominevo/viewer-kit'
import React, { useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { Button, type PastParts, useDateLocale } from '../kit-parts.js'
import { COLUMN_WIDTH, CONTROL, RADIUS, SCREEN_GUTTER, SPACING, TYPOGRAPHY } from '../tokens.js'
import { useChatText } from '../use-chat-text.js'
import { useDeviceNoun } from '../use-device-noun.js'
import { ChatRow } from './ChatRow.js'
import type { ChatKeeper } from './chat-keeper.js'
import type { FoundChat } from './chat-search.js'
import type { ChatStore, ChatSummary, Removal } from './chat-store.js'
import { chatDetail, groupChats, type RowWords, chatName } from './chat-words.js'
import { ListNotice, type ListNoticeProps } from './ListNotice.js'
import { useChatList, usePastSearch } from './use-past-list.js'
import { usePastMenu } from './use-past-menu.js'

/** Drawn at first, and at each "show more": a phone does not draw a thousand rows at once. */
const PAGE = 100

export interface PastChatsProps {
  readonly parts: PastParts
  readonly store: ChatStore
  readonly keeper: ChatKeeper
  readonly onOpen: (id: string) => void
  readonly onNew: () => void
  readonly onClose: () => void
}

export function PastChats(props: PastChatsProps): React.JSX.Element {
  const { parts, store, keeper, onOpen, onNew, onClose } = props
  const { ErrorState, SelectionBar } = parts
  const { colors } = useKitTheme()
  const text = useChatText()
  const confirm = useConfirm()
  const notice = useNotice()
  const locale = useDateLocale()
  const device = useDeviceNoun()
  const list = useChatList(store)
  const [typed, setTyped] = useState('')
  const search = usePastSearch(store, list, typed)
  const [drawn, setDrawn] = useState(PAGE)
  /** `null`: not choosing. */
  const [chosen, setChosen] = useState<ReadonlySet<string> | null>(null)
  const [deleting, setDeleting] = useState(false)

  const chats = list.phase === 'ready' ? list.chats : []
  const unreadable = list.phase === 'ready' ? list.unreadable : 0
  const unread = list.phase === 'ready' ? list.unread : 0
  const notShown = unreadable + unread
  // One that was deleted meanwhile is not chosen any more.
  const picked = chats.filter(({ id }) => chosen?.has(id) === true).map(({ id }) => id)
  const words: RowWords = { text, device, nowMs: Date.now(), locale }

  const removing = async (how: () => Promise<Removal>): Promise<void> => {
    const { all } = await keeper.deleting(how)
    if (!all) notice({ title: text('chat.past.deleteFailed') })
  }
  const remove = (ids: readonly string[]): Promise<void> => removing(() => store.remove(ids))
  const menu = usePastMenu(store, remove)

  const removeChosen = async (): Promise<void> => {
    const sure = await confirm({
      title: text('chat.past.deleteSome.title', { count: picked.length }),
      message: text('chat.past.deleteSome.message'),
      confirmLabel: text('chat.past.delete'),
      destructive: true,
    })
    if (!sure) return
    setDeleting(true)
    await remove(picked)
    setDeleting(false)
    setChosen(null)
  }
  const removeAll = async (): Promise<void> => {
    const sure = await confirm({
      title: text('chat.past.deleteAll.title'),
      message:
        notShown === 0
          ? text('chat.past.deleteSome.message')
          : text('chat.past.deleteAll.unreadable', { count: notShown }),
      confirmLabel: text('chat.past.deleteAll'),
      destructive: true,
    })
    if (sure) await removing(store.removeAll)
  }
  const reload = async (): Promise<void> => {
    await keeper.reload()
    const now = store.list()
    if (now.phase === 'ready' && now.unread > 0)
      notice({ title: text('chat.past.unread', { count: now.unread }) })
  }

  const back = (): void => (chosen === null ? onClose() : setChosen(null))
  useHostBack(() => {
    back()
    return true
  })
  const choose = (): void => {
    setTyped('')
    setChosen(new Set())
  }
  /** What there is to delete on a full phone. */
  const makeRoom = (): ListNoticeProps['action'] => {
    if (chats.length > 0) return { label: text('chat.past.choose'), onPress: choose }
    return notShown === 0
      ? null
      : { label: text('chat.past.deleteAll'), onPress: () => void removeAll() }
  }
  const toggle = (id: string): void =>
    setChosen((now) => {
      if (now === null) return now
      return now.has(id) ? new Set([...now].filter((one) => one !== id)) : new Set([...now, id])
    })

  const muted = [styles.note, { color: colors.foregroundMuted }]
  const row = (chat: ChatSummary, index: number, found: FoundChat | null): React.JSX.Element =>
    chosen === null ? (
      <ChatRow
        key={chat.id}
        title={chatName(text, chat)}
        detail={chatDetail(words, chat, found !== null)}
        marked={found?.title ?? null}
        passage={found?.passage ?? null}
        first={index === 0}
        onOpen={() => onOpen(chat.id)}
        onMenu={() => menu.open(chat)}
      />
    ) : (
      <DataListRow
        key={chat.id}
        testID="chat-past-pick"
        title={chatName(text, chat)}
        subtitle={chatDetail(words, chat, false)}
        selection={{
          shown: true,
          checked: chosen.has(chat.id),
          disabled: deleting,
          onToggle: () => toggle(chat.id),
        }}
      />
    )

  const foundRows = (found: readonly FoundChat[]): React.JSX.Element | null => {
    if (found.length === 0)
      return search.busy ? (
        <SkeletonBox style={styles.skeleton} />
      ) : (
        <EmptyState fill={false} icon="search" title={text('chat.past.noneFound')} />
      )
    return (
      <Section title={text('chat.past.found', { count: found.length })}>
        {found.slice(0, drawn).map((one, index) => row(one.chat, index, one))}
      </Section>
    )
  }
  const body = (): React.ReactNode => {
    if (list.phase === 'loading') return <SkeletonBox style={styles.skeleton} />
    if (list.phase === 'failed')
      return (
        <ErrorState
          testID="chat-past-failed"
          fill={false}
          title={text('chat.past.failed')}
          retryTestID="chat-past-retry"
          onRetry={() => void keeper.reload()}
        />
      )
    if (search.found !== null) return foundRows(search.found)
    if (list.chats.length === 0)
      return notShown > 0 ? null : (
        <EmptyState fill={false} icon="list" title={text('chat.past.empty')} />
      )
    return groupChats(list.chats.slice(0, drawn), words.nowMs).map(({ day, chats: of }) => (
      <Section key={day} testID={`chat-past-${day}`} title={text(`chat.past.${day}`)}>
        {of.map((chat, index) => row(chat, index, null))}
      </Section>
    ))
  }
  const notices = (): React.JSX.Element => (
    <>
      {full ? (
        <ListNotice
          testID="chat-past-full"
          title={text('chat.past.full.title')}
          message={text('chat.past.full.message')}
          action={makeRoom()}
        />
      ) : null}
      {unreadable > 0 ? (
        <ListNotice
          testID="chat-past-unreadable"
          title={text('chat.past.unreadable', { count: unreadable })}
          message={text('chat.past.unreadable.message')}
          action={null}
        />
      ) : null}
      {unread > 0 ? (
        <ListNotice
          testID="chat-past-unread"
          title={text('chat.past.unread', { count: unread })}
          message={text('chat.past.unread.message')}
          action={{ label: text('chat.retry'), onPress: () => void reload() }}
        />
      ) : null}
    </>
  )
  const total = search.found?.length ?? chats.length
  const full = list.phase === 'ready' && list.full

  return (
    <View testID="chat-past" style={[styles.root, { backgroundColor: colors.background }]}>
      {chosen === null ? (
        <ScreenToolbar
          title={text('chat.past.list')}
          onBack={onClose}
          actions={[
            { id: 'new', icon: 'plus', label: text('chat.new'), onPress: onNew },
            ...(chats.length === 0
              ? []
              : [
                  {
                    id: 'choose',
                    icon: 'list',
                    label: text('chat.past.choose'),
                    overflow: true,
                    onPress: choose,
                  },
                ]),
            ...(chats.length + notShown === 0
              ? []
              : [
                  {
                    id: 'delete-all',
                    icon: 'trash',
                    label: text('chat.past.deleteAll'),
                    overflow: true,
                    onPress: () => void removeAll(),
                  },
                ]),
          ]}
        />
      ) : (
        <ScreenToolbar
          title={text('chat.past.chosen', { count: picked.length })}
          onBack={back}
          actions={[]}
        />
      )}
      <SelectionBar
        testID="chat-past-bar"
        visible={chosen !== null}
        actions={[
          {
            id: 'delete-chosen',
            icon: 'trash',
            label: text('chat.past.deleteCount', { count: picked.length }),
            destructive: true,
            disabled: picked.length === 0,
            busy: deleting,
            onPress: () => void removeChosen(),
          },
        ]}
      >
        <KitScreenScroll
          testID="chat-past-scroll"
          style={styles.scroll}
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
        >
          {chosen === null ? notices() : null}
          {chosen === null && chats.length > 0 ? (
            <SearchField
              testID="chat-past-search"
              value={typed}
              onChange={(next) => {
                setTyped(next)
                setDrawn(PAGE)
              }}
              placeholder={text('chat.past.search')}
            />
          ) : null}
          {body()}
          {total > drawn ? (
            <Button
              testID="chat-past-show-more"
              kind="secondary"
              label={text('chat.past.more')}
              onPress={() => setDrawn(drawn + PAGE)}
            />
          ) : null}
          {search.bounded ? <Text style={muted}>{text('chat.past.bounded')}</Text> : null}
          {search.found === null && list.phase === 'ready' ? (
            <Text testID="chat-past-kept" style={muted}>
              {text('chat.past.kept', { device })}
            </Text>
          ) : null}
        </KitScreenScroll>
      </SelectionBar>
      {menu.sheets}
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
  skeleton: { height: 3 * CONTROL.lg, borderRadius: RADIUS.lg },
  note: { textAlign: 'center', fontSize: TYPOGRAPHY.size.sm, lineHeight: SPACING.xl },
})
