/**
 * UsualRow — who answers the new chats of this person (planning#1665): the row, its list, and what the hub did not
 * keep. A pick is saved as soon as it is made, as drawn; until the hub has it, the row says the one before.
 */
import type { AiAvailability, AiChatChoice } from '@dominevo/viewer-kit'
import { Section, useKitTheme } from '@dominevo/viewer-kit'
import React, { useState } from 'react'
import { StyleSheet, Text } from 'react-native'
import { type ChatPick, pickId, pickOf, pickOptions } from './chat-pick.js'
import { Row } from './kit-parts.js'
import { PickSheet } from './PickSheet.js'
import { pickName } from './pick-words.js'
import { SPACING, TYPOGRAPHY } from './tokens.js'
import { UnsavedNotice } from './UnsavedNotice.js'
import { useChatText } from './use-chat-text.js'
import type { UsualSaved } from './use-home-reader.js'
import type { UsualView } from './use-usual-choice.js'

interface Unsaved {
  readonly pick: ChatPick
  readonly why: Exclude<UsualSaved, 'saved'>
}

export interface UsualRowProps {
  readonly usual: UsualView
  readonly choices: readonly AiChatChoice[]
  readonly availabilityOf: (pick: ChatPick) => AiAvailability
}

export function UsualRow({ usual, choices, availabilityOf }: UsualRowProps): React.JSX.Element {
  const { colors } = useKitTheme()
  const text = useChatText()
  const [open, setOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [unsaved, setUnsaved] = useState<Unsaved | null>(null)
  const { choice, failed } = usual
  // The hub keeps only its own models: this device is a pick of one chat.
  const kept = choices.filter(({ owner }) => owner !== null)
  const picked = choice === null ? null : pickOf(choice.chat, choices)

  const save = async (pick: ChatPick): Promise<void> => {
    setSaving(true)
    setUnsaved(null)
    const saved = await usual.save(pickId(pick))
    setSaving(false)
    if (saved !== 'saved') setUnsaved({ pick, why: saved })
  }
  const unread = picked === null && failed
  return (
    <>
      {unsaved === null ? null : (
        <UnsavedNotice
          message={text(`chat.usual.unsaved.${unsaved.why}`)}
          onRetry={unsaved.why === 'gone' ? null : () => void save(unsaved.pick)}
        />
      )}
      <Section testID="chat-usual">
        <Row
          testID="chat-usual-chat"
          label={text('chat.title')}
          description={text(unread ? 'chat.settings.unread' : 'chat.usual.chat')}
          value={picked === null ? (unread ? text('chat.retry') : '…') : pickName(text, picked)}
          action={unread}
          disabled={saving || (picked === null && !failed)}
          last
          onPress={unread ? usual.readAgain : () => setOpen(true)}
        />
      </Section>
      <Text style={[styles.note, { color: colors.foregroundMuted }]}>
        {text('chat.usual.note')}
      </Text>
      {picked === null || choice === null ? null : (
        <PickSheet
          testID="chat-usual-sheet"
          visible={open}
          title={text('chat.title')}
          note={text('chat.usual.sheetNote')}
          options={pickOptions({
            choices: kept,
            picked,
            now: availabilityOf(picked),
            ownFirst: choice.ownFirst,
          })}
          onClose={() => setOpen(false)}
          onPick={(pick) => void save(pick)}
        />
      )}
    </>
  )
}

const styles = StyleSheet.create({
  note: {
    fontSize: TYPOGRAPHY.size.sm,
    lineHeight: SPACING.xl,
    paddingHorizontal: SPACING.xs,
    // Close to the card it is about.
    marginTop: -SPACING.md,
  },
})
