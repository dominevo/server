/** use-answer-menu — what a long press on an answer offers: copy it, or, on the last one, write it again. */
import { useNotice } from '@dominevo/viewer-kit'
import React, { useState } from 'react'
import { Platform } from 'react-native'
import { answerText, canRedo, type ChatState, type Exchange } from './chat-model.js'
import { ActionSheet, MODAL_DISMISS_SETTLE_MS, useKitClipboard, waitMs } from './kit-parts.js'
import { useChatText } from './use-chat-text.js'

export interface AnswerMenu {
  readonly open: (exchange: Exchange) => void
  readonly copy: (text: string) => void
  readonly sheet: React.JSX.Element
}

export function useAnswerMenu(state: ChatState, onRedo: () => void): AnswerMenu {
  const text = useChatText()
  const clipboard = useKitClipboard()
  const notice = useNotice()
  // The answer stays in the sheet while it closes, so its rows do not change under the animation.
  const [menu, setMenu] = useState<{ readonly exchange: Exchange; readonly open: boolean } | null>(
    null,
  )
  const close = (): void => setMenu((now) => (now === null ? null : { ...now, open: false }))
  const copy = async (words: string): Promise<void> => {
    if (!(await clipboard.copy(words))) notice({ title: text('chat.copyFailed') })
  }
  /** The next thing may open a sheet of its own; a phone shows one at a time. */
  const after = async (next: () => void | Promise<void>): Promise<void> => {
    close()
    if (Platform.OS !== 'web') await waitMs(MODAL_DISMISS_SETTLE_MS)
    await next()
  }
  const last = menu !== null && canRedo(state) && state.exchanges.at(-1)?.id === menu.exchange.id
  const words = menu === null ? '' : answerText(menu.exchange.answer)
  return {
    open: (exchange) => setMenu({ exchange, open: true }),
    copy: (value) => void copy(value),
    sheet: (
      <ActionSheet
        testID="chat-answer-menu"
        visible={menu?.open === true}
        title={text('chat.answer')}
        onClose={close}
        actions={[
          { id: 'copy', label: text('chat.copy'), onPress: () => void after(() => copy(words)) },
          ...(last
            ? [{ id: 'redo', label: text('chat.redo'), onPress: () => void after(onRedo) }]
            : []),
        ]}
      />
    ),
  }
}
