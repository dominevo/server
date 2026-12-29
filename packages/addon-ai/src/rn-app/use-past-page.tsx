/**
 * use-past-page — opens "Your chats", and leaves the chat on the screen for another: what is being written stops, what
 * is known of it is saved, and the person is asked before anything is lost.
 */
import { type ConfirmOptions, useConfirm, useNotice } from '@dominevo/viewer-kit'
import React, { useRef, useState, useSyncExternalStore } from 'react'
import type { ChatSession } from './chat-session.js'
import { PAST } from './kit-parts.js'
import type { ChatStore, SaveProblem } from './past/chat-store.js'
import { PastChats } from './past/PastChats.js'
import { useChatText } from './use-chat-text.js'
import type { Past } from './use-past-chats.js'

export interface PastPage {
  /** Why the chat on the screen is not saved. */
  readonly problem: SaveProblem | null
  /** Its photos that this phone did not keep. */
  readonly unkept: readonly string[]
  /** `null`: no chat is kept here, so there is no list. */
  readonly show: (() => void) | null
  readonly renew: () => Promise<void>
  /** Drawn over the chat, with a toolbar of its own; `null` while it is closed. */
  readonly page: React.JSX.Element | null
}

const noSubscription = (): (() => void) => () => undefined
const noProblem = (): null => null
const NONE: readonly string[] = []
const noneUnkept = (): readonly string[] => NONE

export function usePastPage(session: ChatSession, past: Past, onOpened: () => void): PastPage {
  const text = useChatText()
  const confirm = useConfirm()
  const notice = useNotice()
  const kept = past.kind === 'kept' ? past : null
  const problem = useSyncExternalStore(
    kept?.keeper.subscribe ?? noSubscription,
    kept?.keeper.problem ?? noProblem,
    kept?.keeper.problem ?? noProblem,
  )
  const unkept = useSyncExternalStore(
    kept?.keeper.subscribe ?? noSubscription,
    kept?.keeper.unkept ?? noneUnkept,
    kept?.keeper.unkept ?? noneUnkept,
  )
  // Whose list is open: with another person it is closed.
  const [listed, setListed] = useState<ChatStore | null>(null)
  const close = (): void => setListed(null)
  /** One chat is left at a time: a second tap meanwhile does nothing. */
  const leaving = useRef(false)

  /** `false`: the person stays. */
  const mayLeave = async (question: ConfirmOptions): Promise<boolean> => {
    if (session.state().run !== null) {
      if (!(await confirm(question))) return false
      if (kept !== null) session.stop()
    }
    if (kept === null) return true
    await kept.keeper.settled()
    if (kept.keeper.problem() === null) return true
    return confirm({
      title: text('chat.past.loseConfirm.title'),
      message: text('chat.past.loseConfirm.message'),
      confirmLabel: text('chat.past.loseConfirm.confirm'),
      destructive: true,
    })
  }
  const once = async (leave: () => Promise<void>): Promise<void> => {
    if (leaving.current) return
    leaving.current = true
    try {
      await leave()
    } finally {
      leaving.current = false
    }
  }

  const leaveMessage = (): string =>
    text(
      kept === null || kept.keeper.deleted()
        ? 'chat.newConfirm.message'
        : 'chat.past.newConfirm.message',
    )

  const renew = async (): Promise<void> => {
    if (kept === null && session.state().run === null) {
      session.renew()
      return
    }
    await once(async () => {
      const { chatId } = session.state()
      const sure = await mayLeave({
        title: text('chat.newConfirm.title'),
        message: leaveMessage(),
        confirmLabel: text('chat.newConfirm.confirm'),
      })
      // Meanwhile the chat may have gone with its person.
      if (!sure || session.state().chatId !== chatId) return
      session.renew()
      close()
    })
  }

  const open = (id: string): Promise<void> =>
    once(async () => {
      if (kept === null) return
      const { store, keeper } = kept
      if (keeper.current() === id) {
        close()
        return
      }
      const { chatId } = session.state()
      const chat = await store.read(id)
      if (chat === null) {
        notice({ title: text('chat.past.cannotOpen') })
        return
      }
      const sure = await mayLeave({
        title: text('chat.past.openConfirm.title'),
        message: leaveMessage(),
        confirmLabel: text('chat.past.openConfirm.confirm'),
      })
      if (!sure || session.state().chatId !== chatId) return
      keeper.open(id, chat)
      onOpened()
      close()
    })

  const show = (): void => {
    if (kept === null) return
    setListed(kept.store)
    // Again, if it could not all be read.
    void kept.keeper.reload()
  }
  return {
    problem,
    unkept,
    show: kept === null ? null : show,
    renew,
    page:
      PAST === null || kept === null || listed !== kept.store ? null : (
        <PastChats
          parts={PAST}
          store={kept.store}
          keeper={kept.keeper}
          onOpen={(id) => void open(id)}
          onNew={() => void renew()}
          onClose={close}
        />
      ),
  }
}
