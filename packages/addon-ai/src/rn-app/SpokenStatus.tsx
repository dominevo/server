/**
 * SpokenStatus — one short sentence for a screen reader each time the answer changes state, in place of the growing
 * text. Nothing is drawn. iOS has no live regions: there the sentence is announced.
 */
import React, { useEffect } from 'react'
import { AccessibilityInfo, Platform, StyleSheet, Text } from 'react-native'
import { answerText, type ChatState } from './chat-model.js'
import { failureNote, type Note, type NotePlace } from './chat-notes.js'
import { useDateLocale } from './kit-parts.js'
import { sentence, useChatText } from './use-chat-text.js'
import { useDeviceNoun } from './use-device-noun.js'
import { useNotePlace } from './use-note-place.js'

function statusOf(
  state: ChatState,
  notice: Note | null,
  locale: string,
  place: NotePlace,
): Note | null {
  if (notice !== null) return notice
  const answer = state.exchanges.at(-1)?.answer
  if (answer === undefined) return null
  if (answer.phase === 'waiting') return { key: 'chat.spoken.preparing', action: null }
  if (answer.phase === 'writing') return { key: 'chat.spoken.writing', action: null }
  if (answer.end.kind === 'done') return { key: 'chat.spoken.done', action: null }
  if (answer.end.kind === 'stopped') return { key: 'chat.stopped', action: null }
  const failed = { ...answer.end, partial: answerText(answer) !== '' }
  return failureNote(failed, Date.now(), locale, place)
}

export interface SpokenStatusProps {
  readonly state: ChatState
  /** Why the message was not sent. */
  readonly notice: Note | null
}

export function SpokenStatus({ state, notice }: SpokenStatusProps): React.JSX.Element {
  const text = useChatText()
  const device = useDeviceNoun()
  const note = statusOf(state, notice, useDateLocale(), useNotePlace())
  const words = note === null ? '' : sentence(text(note.key, { device, ...note.vars }))
  useEffect(() => {
    if (Platform.OS === 'ios' && words !== '') AccessibilityInfo.announceForAccessibility(words)
  }, [words])
  return (
    <Text testID="chat-spoken" aria-live="polite" style={styles.unseen}>
      {words}
    </Text>
  )
}

const styles = StyleSheet.create({
  unseen: { position: 'absolute', width: 1, height: 1, overflow: 'hidden', opacity: 0 },
})
