/**
 * WhoAnswers — the line above the conversation: who will answer, before anything is sent. Where nobody can, the reason
 * and the next step take its place; while nobody has said yet, a skeleton, then a way to ask again.
 */
import { SkeletonBox, useKitTheme } from '@dominevo/viewer-kit'
import React from 'react'
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native'
import { type Answerer, type Who, whoOf } from './chat-answerer.js'
import type { ChatPick } from './chat-pick.js'
import {
  type Note,
  type NoteAction,
  PREPARING_NOTE,
  UNKNOWN_NOTE,
  unavailableNote,
} from './chat-notes.js'
import { useDateLocale } from './kit-parts.js'
import { NoteCard } from './NoteCard.js'
import { troubleNote } from './own/own-words.js'
import { photoEyeWords } from './photo-eye.js'
import { pickName } from './pick-words.js'
import { COLUMN_WIDTH, CONTROL, RADIUS, SCREEN_GUTTER, SPACING, TYPOGRAPHY } from './tokens.js'
import type { ChatView } from './use-chat-session.js'
import { sentence, useChatText } from './use-chat-text.js'
import { useDeviceNoun } from './use-device-noun.js'
import { notePlace } from './use-note-place.js'

interface WhoPillProps {
  /** `null`: nobody can now. */
  readonly who: Who | null
  /** Whom this chat was given. */
  readonly pick: ChatPick
  /** The name of the service online; `null` = there is none to show. */
  readonly service: string | null
  /** There is something behind it. */
  readonly opens: boolean
  readonly hint: string
  readonly onPress: () => void
}

function WhoPill({ who, pick, service, opens, hint, onPress }: WhoPillProps): React.JSX.Element {
  const { colors } = useKitTheme()
  const text = useChatText()
  const device = useDeviceNoun()
  // Automatic says where the answer comes from; this device has no better name than itself.
  const model = who === null || (pick !== 'auto' && who !== 'device')
  const label = model
    ? text('chat.who.model', { model: pickName(text, pick) })
    : sentence(text(`chat.who.${who}`, { device, service: service ?? text('chat.home.online') }))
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
  /** Opens who can be picked for this chat; `null`: nobody can. */
  readonly onPick: (() => void) | null
  /** Opens one of the person's own accounts. */
  readonly onAccount: (accountId: string) => void
}

export function WhoAnswers({ view, onPick, onAccount }: WhoAnswersProps): React.JSX.Element {
  const { colors } = useKitTheme()
  const text = useChatText()
  const { late, askAgain, openSettings, trouble } = view
  const locale = useDateLocale()
  const { run } = view.state
  // While an answer is written, who writes it; a choice changed meanwhile is for the next one.
  const answerer: Answerer = run === null ? view.answerer : { kind: 'ready', who: whoOf(run.reach) }
  const act = (action: NoteAction): void => {
    if (action === 'retry') askAgain()
    else if (action === 'who' && onPick !== null) onPick()
    else if (action === 'account' && trouble !== null && 'account' in trouble)
      onAccount(trouble.account.accountId)
    else openSettings()
  }
  const pick = run?.pick ?? view.pick ?? 'auto'
  // Whom it was given stays said, and can be changed, also when nobody can answer now.
  const stuck = answerer.kind === 'none' && onPick !== null
  const said = answerer.kind === 'ready' || answerer.kind === 'preparing'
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
      {said || stuck ? (
        <WhoPill
          who={said ? answerer.who : null}
          pick={pick}
          service={view.service}
          // A browser has no model of its own: without a list there is nothing to open.
          opens={onPick !== null || Platform.OS !== 'web'}
          hint={text(onPick === null ? 'chat.who.hint' : 'chat.pick.hint')}
          onPress={onPick ?? openSettings}
        />
      ) : null}
      {said && view.photoEye !== null ? (
        <Text testID="chat-photo-eye" style={[styles.eye, { color: colors.foregroundMuted }]}>
          {photoEyeWords(text, view.photoEye)}
        </Text>
      ) : null}
      {answerer.kind === 'none' && trouble !== null
        ? card(
            troubleNote(
              { text, locale, now: Date.now() },
              trouble,
              pickName(text, pick),
              onPick !== null,
            ),
            'chat-own-trouble',
          )
        : null}
      {answerer.kind === 'none' && trouble === null
        ? card(unavailableNote(answerer.reason, notePlace(onPick !== null)), 'chat-unavailable')
        : null}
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
  eye: { fontSize: TYPOGRAPHY.size.sm, lineHeight: SPACING.xl, textAlign: 'center' },
  // The kit's box fills its parent unless it is told to take part in the layout.
  skeleton: { position: 'relative', width: 168, height: PILL_HEIGHT, borderRadius: RADIUS.pill },
})
