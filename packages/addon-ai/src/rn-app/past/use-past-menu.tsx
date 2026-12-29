/**
 * use-past-menu — what the `⋯` of a kept chat offers: another name, its whole text, its deletion. A phone shows one
 * sheet at a time, so the next one waits until this one is gone.
 */
import {
  FormSheet,
  MenuRow,
  SheetHeader,
  SheetModal,
  useConfirm,
  useKitTheme,
  useNotice,
} from '@dominevo/viewer-kit'
import React, { useState } from 'react'
import { Platform, StyleSheet, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { MODAL_DISMISS_SETTLE_MS, useKitClipboard, waitMs } from '../kit-parts.js'
import { RADIUS, SPACING } from '../tokens.js'
import { useChatText } from '../use-chat-text.js'
import type { ChatStore, ChatSummary } from './chat-store.js'
import { chatAsText, chatName } from './chat-words.js'

export interface PastMenu {
  readonly open: (chat: ChatSummary) => void
  readonly sheets: React.JSX.Element
}

interface Renaming {
  readonly id: string
  readonly name: string
  readonly busy: boolean
}

export function usePastMenu(
  store: ChatStore,
  onDelete: (ids: readonly string[]) => Promise<void>,
): PastMenu {
  const { colors } = useKitTheme()
  const text = useChatText()
  const insets = useSafeAreaInsets()
  const confirm = useConfirm()
  const notice = useNotice()
  const clipboard = useKitClipboard()
  // The chat stays while the sheet closes, so its title does not change under the animation.
  const [menu, setMenu] = useState<{ readonly chat: ChatSummary; readonly open: boolean } | null>(
    null,
  )
  const [renaming, setRenaming] = useState<Renaming | null>(null)
  const chat = menu?.chat ?? null
  const close = (): void => setMenu((now) => (now === null ? null : { ...now, open: false }))

  const after = async (next: (of: ChatSummary) => void | Promise<void>): Promise<void> => {
    close()
    if (Platform.OS !== 'web') await waitMs(MODAL_DISMISS_SETTLE_MS)
    if (chat !== null) await next(chat)
  }
  const copy = async ({ id }: ChatSummary): Promise<void> => {
    const kept = await store.read(id)
    const copied = kept !== null && (await clipboard.copy(chatAsText(text, kept.exchanges)))
    if (!copied) notice({ title: text('chat.copyFailed') })
  }
  const remove = async (of: ChatSummary): Promise<void> => {
    const sure = await confirm({
      title: text('chat.past.deleteConfirm.title', { title: chatName(text, of) }),
      message: text('chat.past.deleteConfirm.message'),
      confirmLabel: text('chat.past.delete'),
      destructive: true,
    })
    if (sure) await onDelete([of.id])
  }
  const rename = async (): Promise<void> => {
    if (renaming === null || renaming.busy || renaming.name.trim() === '') return
    setRenaming({ ...renaming, busy: true })
    const result = await store.rename(renaming.id, renaming.name)
    setRenaming(null)
    if (result === 'saved') return
    if (Platform.OS !== 'web') await waitMs(MODAL_DISMISS_SETTLE_MS)
    notice({ title: text('chat.past.renameFailed') })
  }

  return {
    open: (of) => setMenu({ chat: of, open: true }),
    sheets: (
      <>
        <SheetModal
          testID="chat-past-menu"
          visible={menu?.open === true}
          dialogLabel={chat === null ? '' : chatName(text, chat)}
          onClose={close}
          sheetStyle={[
            styles.sheet,
            { backgroundColor: colors.background, paddingBottom: insets.bottom + SPACING.xl },
          ]}
        >
          <SheetHeader title={chat === null ? '' : chatName(text, chat)} onClose={close} />
          <View
            style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}
          >
            <MenuRow
              testID="chat-past-rename"
              icon="pencil"
              label={text('chat.past.rename')}
              onPress={() =>
                void after(({ id, title }) => setRenaming({ id, name: title, busy: false }))
              }
            />
            <View style={[styles.line, { borderColor: colors.borderSubtle }]} />
            <MenuRow
              testID="chat-past-copy"
              icon="copy"
              label={text('chat.past.copy')}
              onPress={() => void after(copy)}
            />
            <View style={[styles.line, { borderColor: colors.borderSubtle }]} />
            <MenuRow
              testID="chat-past-delete"
              icon="trash"
              destructive
              label={text('chat.past.delete')}
              onPress={() => void after(remove)}
            />
          </View>
        </SheetModal>
        <FormSheet
          testID="chat-past-name"
          visible={renaming !== null}
          title={text('chat.past.rename')}
          fields={[{ id: 'name', label: text('chat.past.name'), required: true }]}
          values={{ name: renaming?.name ?? '' }}
          busy={renaming?.busy === true}
          onChange={(_id, name) =>
            setRenaming((now) => (now === null || now.busy ? now : { ...now, name }))
          }
          onSubmit={() => void rename()}
          onCancel={() => setRenaming(null)}
        />
      </>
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
  card: { borderWidth: 1, borderRadius: RADIUS.lg, overflow: 'hidden' },
  line: { borderTopWidth: 1 },
})
