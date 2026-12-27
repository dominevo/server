/**
 * use-answer-pages — what a tap inside an answer opens over the chat: a table on the whole screen, a link's address.
 *
 * What is open belongs to one chat. With another one (a new chat, another person) it is gone at once, and forgotten.
 */
import { useNotice } from '@dominevo/viewer-kit'
import React, { useMemo, useState } from 'react'
import { Linking, Platform } from 'react-native'
import { MODAL_DISMISS_SETTLE_MS, useKitClipboard, waitMs } from './kit-parts.js'
import { LinkSheet } from './LinkSheet.js'
import type { TableBlock } from './markup/blocks.js'
import type { MarkupActions } from './markup/markup-actions.js'
import { tableAsText } from './markup/table.js'
import { useChatText } from './use-chat-text.js'
import { useStable } from './use-stable.js'

interface Opened {
  readonly chatId: number
  readonly table: TableBlock | null
  /** The address stays while the sheet closes, so it does not change under the animation. */
  readonly link: { readonly href: string; readonly open: boolean } | null
}

export interface AnswerPages {
  /** For the blocks of the answers; never changes. */
  readonly actions: MarkupActions
  readonly table: TableBlock | null
  readonly closeTable: () => void
  readonly copyTable: () => void
  readonly linkSheet: React.JSX.Element
}

export function useAnswerPages(chatId: number): AnswerPages {
  const text = useChatText()
  const clipboard = useKitClipboard()
  const notice = useNotice()
  const none: Opened = { chatId, table: null, link: null }
  const [opened, setOpened] = useState<Opened>(none)
  // While drawing: React draws again with it before anything is shown.
  if (opened.chatId !== chatId) setOpened(none)
  const { table, link } = opened

  const copy = async (words: string): Promise<void> => {
    if (!(await clipboard.copy(words))) notice({ title: text('chat.copyFailed') })
  }
  const onCopy = useStable((words: string) => void copy(words))
  const actions = useMemo<MarkupActions>(
    () => ({
      onCopy,
      onLink: (href) => setOpened((now) => ({ ...now, link: { href, open: true } })),
      onTable: (tapped) => setOpened((now) => ({ ...now, table: tapped })),
    }),
    [onCopy],
  )
  const closeLink = (): void =>
    setOpened((now) => ({ ...now, link: now.link === null ? null : { ...now.link, open: false } }))
  const href = link?.href ?? ''
  const openLink = async (): Promise<void> => {
    // At the tap itself: a browser opens a page only then.
    const opening = Linking.openURL(href)
    closeLink()
    try {
      await opening
    } catch {
      // A phone shows one sheet at a time.
      if (Platform.OS !== 'web') await waitMs(MODAL_DISMISS_SETTLE_MS)
      notice({ title: text('chat.link.failed') })
    }
  }
  return {
    actions,
    table,
    closeTable: () => setOpened((now) => ({ ...now, table: null })),
    copyTable: () => {
      if (table !== null) onCopy(tableAsText(table))
    },
    linkSheet: (
      <LinkSheet
        visible={link?.open === true}
        href={href}
        onClose={closeLink}
        onCopy={() => {
          onCopy(href)
          closeLink()
        }}
        onOpen={() => void openLink()}
      />
    ),
  }
}
