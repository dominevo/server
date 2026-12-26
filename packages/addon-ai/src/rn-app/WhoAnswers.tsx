/**
 * WhoAnswers — the line above the conversation: who will answer, before anything is sent. Where nobody can, the reason
 * and the next step take its place; while nobody has said yet, a skeleton, then a way to ask again.
 */
import { SkeletonBox, useKitTheme } from '@dominevo/viewer-kit'
import React from 'react'
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native'
import { type Answerer, type Who, whoOf } from './chat-answerer.js'
import {
  type Note,
  type NoteAction,
  PREPARING_NOTE,
  UNKNOWN_NOTE,
  unavailableNote,
} from './chat-notes.js'
import { NoteCard } from './NoteCard.js'
import { COLUMN_WIDTH, CONTROL, RADIUS, SCREEN_GUTTER, SPACING, TYPOGRAPHY } from './tokens.js'
import type { ChatView } from './use-chat-session.js'
import { sentence, useChatText } from './use-chat-text.js'
import { useDeviceNoun } from './use-device-noun.js'

interface WhoPillProps {
  readonly who: Who
  readonly onPress: () => void
}

function WhoPill({ who, onPress }: WhoPillProps): React.JSX.Element {
  const { colors } = useKitTheme()
  const text = useChatText()
  const device = useDeviceNoun()
  // A browser has no model of its own: there is no choice to open.
  const choice = Platform.OS !== 'web'
  const label = sentence(text(who === 'device' ? 'chat.who.device' : 'chat.who.hub', { device }))
  const pill = (
    <View style={[styles.pill, { backgroundColor: colors.backgroundElevated }]}>
      <Text style={[styles.pillText, { color: colors.foregroundMuted }]}>
        {choice ? `${label} ›` : label}
      </Text>
    </View>
  )
  if (!choice) return <View testID="chat-who">{pill}</View>
  return (
    <Pressable
      testID="chat-who"
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={text('chat.who.hint')}
      hitSlop={SPACING.md}
      onPress={onPress}
    >
      {pill}
    </Pressable>
  )
}

export interface WhoAnswersProps {
  readonly view: ChatView
}

export function WhoAnswers({ view }: WhoAnswersProps): React.JSX.Element {
  const { late, askAgain, openSettings } = view
  const { run } = view.state
  // While an answer is written, who writes it; a choice changed meanwhile is for the next one.
  const answerer: Answerer = run === null ? view.answerer : { kind: 'ready', who: whoOf(run.reach) }
  const act = (action: NoteAction): void => (action === 'retry' ? askAgain() : openSettings())
  const card = (note: Note, testID: string): React.JSX.Element => (
    <View style={styles.wide}>
      <NoteCard note={note} testID={testID} onAction={act} />
    </View>
  )
  return (
    <View style={styles.root}>
      {answerer.kind === 'checking' && !late ? (
        <View testID="chat-checking">
          <SkeletonBox style={styles.skeleton} />
        </View>
      ) : null}
      {answerer.kind === 'checking' && late ? card(UNKNOWN_NOTE, 'chat-unknown') : null}
      {answerer.kind === 'none'
        ? card(unavailableNote(answerer.reason, Platform.OS === 'web'), 'chat-unavailable')
        : null}
      {answerer.kind === 'ready' || answerer.kind === 'preparing' ? (
        <WhoPill who={answerer.who} onPress={openSettings} />
      ) : null}
      {answerer.kind === 'preparing' ? card(PREPARING_NOTE, 'chat-preparing') : null}
    </View>
  )
}

const PILL_HEIGHT = CONTROL.sm

const styles = StyleSheet.create({
  root: {
    width: '100%',
    maxWidth: COLUMN_WIDTH,
    alignSelf: 'center',
    alignItems: 'center',
    gap: SPACING.lg,
    paddingHorizontal: SCREEN_GUTTER,
    // The same air above, under the line of the bar, as below, where the conversation adds its own.
    paddingTop: SPACING.lg,
    paddingBottom: SPACING.md,
  },
  wide: { alignSelf: 'stretch' },
  pill: {
    minHeight: PILL_HEIGHT,
    justifyContent: 'center',
    borderRadius: RADIUS.pill,
    paddingHorizontal: SPACING.lg,
  },
  pillText: { fontSize: TYPOGRAPHY.size.sm },
  // The kit's box fills its parent unless it is told to take part in the layout.
  skeleton: { position: 'relative', width: 168, height: PILL_HEIGHT, borderRadius: RADIUS.pill },
})
