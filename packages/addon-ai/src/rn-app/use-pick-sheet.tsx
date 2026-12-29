/** use-pick-sheet — behind the line above the chat: who answers this one, whatever answers the others. */
import React, { useState } from 'react'
import { Platform } from 'react-native'
import { type ChatPick, pickOptions } from './chat-pick.js'
import { MODAL_DISMISS_SETTLE_MS, waitMs } from './kit-parts.js'
import { ownChoices } from './own/own-accounts.js'
import { automaticOrder } from './pick-words.js'
import { PickSheet } from './PickSheet.js'
import type { ChatView } from './use-chat-session.js'
import { useChatText } from './use-chat-text.js'

export interface PickSheetView {
  /** `null`: there is nothing to pick from. */
  readonly open: (() => void) | null
  readonly sheet: React.JSX.Element | null
}

export function usePickSheet({
  state,
  session,
  pick,
  choices,
  usual,
  accounts: { own },
  availabilityOf,
  looking,
}: ChatView): PickSheetView {
  const text = useChatText()
  // Of which chat: with another one it is closed.
  const [openFor, setOpenFor] = useState<number | null>(null)
  // A model that is gone can be left even where nobody else can be picked.
  if (pick === null || (choices === null && pick === 'auto')) return { open: null, sheet: null }
  const ownFirst = usual.choice?.ownFirst ?? true
  const choose = async (next: ChatPick): Promise<void> => {
    const { chatId } = state
    // The shell may ask for a yes in a sheet of its own; a phone shows one at a time.
    if (Platform.OS !== 'web') await waitMs(MODAL_DISMISS_SETTLE_MS)
    if (session.state().chatId === chatId) session.pick(next)
  }
  return {
    open: () => setOpenFor(state.chatId),
    sheet: (
      <PickSheet
        testID="chat-pick-sheet"
        visible={openFor === state.chatId}
        title={text('chat.pick.title')}
        note={text('chat.pick.note')}
        automatic={automaticOrder(own, ownFirst)}
        options={pickOptions({
          choices: choices ?? [],
          picked: pick,
          now: availabilityOf(pick),
          ownFirst,
          own: ownChoices(own, Date.now()),
          looking,
        })}
        onClose={() => setOpenFor(null)}
        onPick={(next) => void choose(next)}
      />
    ),
  }
}
