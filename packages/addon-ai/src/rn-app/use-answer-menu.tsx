/**
 * use-answer-menu — what a long press on an answer offers: copy it, or, on the last one, write it again.
 *
 * It holds the id of the answer, never its words: they are read from the conversation when they are needed, so an
 * answer that is gone (a new chat, another person) closes the menu and leaves nothing to copy.
 */
import { useNotice } from '@dominevo/viewer-kit'
import React, { useState } from 'react'
import { Platform } from 'react-native'
import { answerText, type ChatState, canRedo, type Exchange } from './chat-model.js'
import type { ChatSession } from './chat-session.js'
import { ActionSheet, MODAL_DISMISS_SETTLE_MS, useKitClipboard, waitMs } from './kit-parts.js'
import { useChatText } from './use-chat-text.js'

export interface AnswerMenu {
  readonly open: (exchangeId: number) => void
  readonly copy: (exchangeId: number) => void
  readonly sheet: React.JSX.Element
}

function exchangeOf(state: ChatState, id: number | undefined): Exchange | undefined {
  return state.exchanges.find((exchange) => exchange.id === id)
}

/** Whether this answer is the one that may be written again. */
function isRedoable(state: ChatState, id: number | undefined): boolean {
  return canRedo(state) && state.exchanges.at(-1)?.id === id
}

export function useAnswerMenu(
  state: ChatState,
  session: ChatSession,
  onRedo: () => void,
): AnswerMenu {
  const text = useChatText()
  const clipboard = useKitClipboard()
  const notice = useNotice()
  // The id stays while the sheet closes, so its rows do not change under the animation.
  const [menu, setMenu] = useState<{ readonly id: number; readonly open: boolean } | null>(null)
  const id = menu?.id
  const close = (): void => setMenu((now) => (now === null ? null : { ...now, open: false }))
  const copy = async (exchangeId: number): Promise<void> => {
    const exchange = exchangeOf(session.state(), exchangeId)
    if (exchange === undefined) return
    if (!(await clipboard.copy(answerText(exchange.answer))))
      notice({ title: text('chat.copyFailed') })
  }
  /** The next thing may open a sheet of its own; a phone shows one at a time. */
  const after = async (next: (exchangeId: number) => void | Promise<void>): Promise<void> => {
    close()
    if (Platform.OS !== 'web') await waitMs(MODAL_DISMISS_SETTLE_MS)
    if (id !== undefined) await next(id)
  }
  const redo = (exchangeId: number): void => {
    if (isRedoable(session.state(), exchangeId)) onRedo()
  }
  return {
    open: (exchangeId) => setMenu({ id: exchangeId, open: true }),
    copy: (exchangeId) => void copy(exchangeId),
    sheet: (
      <ActionSheet
        testID="chat-answer-menu"
        visible={menu?.open === true && exchangeOf(state, id) !== undefined}
        title={text('chat.answer')}
        onClose={close}
        actions={[
          { id: 'copy', label: text('chat.copy'), onPress: () => void after(copy) },
          ...(isRedoable(state, id)
            ? [{ id: 'redo', label: text('chat.redo'), onPress: () => void after(redo) }]
            : []),
        ]}
      />
    ),
  }
}
