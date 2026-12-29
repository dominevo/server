/** NoteCard — why an answer is not there, and what to do about it. */
import React from 'react'
import type { Note, NoteAction } from './chat-notes.js'
import { type BoxAction, NoteBox } from './NoteBox.js'
import { sentence, useChatText } from './use-chat-text.js'
import { useDeviceNoun } from './use-device-noun.js'

const LABELS: Readonly<Record<NoteAction, string>> = {
  retry: 'chat.retry',
  settings: 'chat.settings',
  who: 'chat.pick.change',
  account: 'chat.own.open',
}

export interface NoteCardProps {
  readonly note: Note
  /** Absent: the note is only read (an older answer, whose question is no longer the last). */
  readonly onAction?: (action: NoteAction) => void
  readonly testID: string
}

export function NoteCard({ note, onAction, testID }: NoteCardProps): React.JSX.Element {
  const text = useChatText()
  const device = useDeviceNoun()
  const { key, vars, nextKey, action, also } = note
  const button = (id: string, does: NoteAction | null | undefined): readonly BoxAction[] =>
    onAction === undefined || does === null || does === undefined
      ? []
      : [{ id, label: text(LABELS[does]), onPress: () => onAction(does) }]
  return (
    <NoteBox
      testID={testID}
      lines={[
        sentence(text(key, { device, ...vars })),
        ...(nextKey === undefined ? [] : [text(nextKey)]),
      ]}
      actions={[...button('action', action), ...button('also', also)]}
    />
  )
}
