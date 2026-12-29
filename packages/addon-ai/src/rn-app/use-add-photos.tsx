/**
 * use-add-photos — the "+" of the field (planning#1665): from where, how many still fit, and what is said when a photo
 * is not added. A browser opens its chooser only from the tap itself, so nothing is awaited before the kit is asked.
 */
import { useConfirm } from '@dominevo/viewer-kit'
import React, { useEffect, useRef, useState } from 'react'
import type { ChatSession } from './chat-session.js'
import { ActionSheet } from './kit-parts.js'
import { type KitPhotos, MOST_PHOTOS, type PhotosAdded, type PhotoSource } from './photo-kit.js'
import type { ChatView } from './use-chat-session.js'
import { useChatText } from './use-chat-text.js'

export interface AddPhotos {
  /** `null`: no photo can be added here, and there is no button. */
  readonly open: (() => void) | null
  /** No more fit, or one is being made ready. */
  readonly disabled: boolean
  readonly adding: boolean
  readonly sheet: React.JSX.Element | null
}

const NONE: PhotosAdded = { images: [], problems: ['failed'] }

export function useAddPhotos({
  state,
  session,
  photos: kit,
}: Pick<ChatView, 'state' | 'session' | 'photos'>): AddPhotos {
  const text = useChatText()
  const confirm = useConfirm()
  const [shown, setShown] = useState(false)
  const [adding, setAdding] = useState(false)
  const here = useRef(true)
  useEffect(() => {
    here.current = true
    return () => void (here.current = false)
  }, [])
  const room = MOST_PHOTOS - state.photos.length
  const sources = kit?.sources ?? []
  if (kit === null || sources.length === 0)
    return { open: null, disabled: true, adding: false, sheet: null }

  const denied = async (source: PhotoSource, open: () => void): Promise<void> => {
    const what = source === 'camera' ? 'camera' : 'library'
    const sure = await confirm({
      title: text(`chat.photo.denied.${what}`),
      message: text(`chat.photo.denied.${what}.next`),
      confirmLabel: text('chat.photo.denied.settings'),
    })
    if (sure) open()
  }
  const take = async (of: KitPhotos, source: PhotoSource): Promise<void> => {
    setAdding(true)
    const { images, problems } = await of.add(source, room).catch(() => NONE)
    // The app went, or somebody else is here: they belong to no message.
    if (!here.current || !isSame(session, state.chatId)) {
      if (images.length > 0) void of.remove(images.map(({ id }) => id))
      if (here.current) setAdding(false)
      return
    }
    setAdding(false)
    session.attach(images)
    const [problem] = problems
    if (problem === undefined) return
    if (problem === 'permission-denied' && of.openSystemSettings !== null)
      await denied(source, of.openSystemSettings)
    else session.notice({ kind: 'photo', problem })
  }
  const pick = (source: PhotoSource): void => {
    setShown(false)
    void take(kit, source)
  }
  const [only, ...others] = sources
  return {
    open: () => (only !== undefined && others.length === 0 ? pick(only) : setShown(true)),
    disabled: adding || room <= 0,
    adding,
    sheet: (
      <ActionSheet
        testID="chat-add-sheet"
        visible={shown}
        title={text('chat.photo.add')}
        onClose={() => setShown(false)}
        actions={sources.map((source) => ({
          id: source,
          label: text(`chat.photo.from.${source}`),
          ...(source === 'camera'
            ? {}
            : { description: text('chat.photo.most', { max: MOST_PHOTOS }) }),
          onPress: () => pick(source),
        }))}
      />
    ),
  }
}

const isSame = (session: ChatSession, chatId: number): boolean => session.state().chatId === chatId
