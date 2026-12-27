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
  /** The name of the service online; `null` = there is none to show. */
  readonly service: string | null
  /** There is something behind it. */
  readonly opens: boolean
  readonly hint: string
  readonly onPress: () => void
}

function WhoPill({ who, service, opens, hint, onPress }: WhoPillProps): React.JSX.Element {
  const { colors } = useKitTheme()
  const text = useChatText()
  const device = useDeviceNoun()
  const label = sentence(
    text(`chat.who.${who}`, { device, service: service ?? text('chat.home.online') }),
  )
  const pill = (
    <View style={[styles.pill, { backgroundColor: colors.backgroundElevated }]}>
      <Text style={[styles.pillText, { color: colors.foregroundMuted }]}>
        {opens ? `${label} ›` : label}
      </Text>
    </View>
  )
  if (!opens) return <View testID="chat-who">{pill}</View>
  return (
    <Pressable
      testID="chat-who"
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={hint}
      hitSlop={SPACING.md}
      onPress={onPress}
    >
      {pill}
    </Pressable>
  )
}

export interface WhoAnswersProps {
  readonly view: ChatView
  /** What is sent of the home, and the way to take the yes back. */
  readonly onHome: () => void
}

export function WhoAnswers({ view, onHome }: WhoAnswersProps): React.JSX.Element {
  const text = useChatText()
  const { late, askAgain, openSettings } = view
  const { consent } = view.homeConsent
  const given = consent?.allowed === true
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
        <WhoPill
          who={answerer.who}
          service={consent?.destination.provider ?? null}
          // A browser has no model of its own: there is no choice to open, but a yes can be taken back.
          opens={given || Platform.OS !== 'web'}
          hint={text(given ? 'chat.home.given.hint' : 'chat.who.hint')}
          onPress={given ? onHome : openSettings}
        />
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
