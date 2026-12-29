/**
 * Answer — one answer: waiting for the first words, growing, or ended with a line that says how. The text grows without
 * a live region, or a screen reader would read it all again at every piece; `SpokenStatus` says when it is ready.
 */
import { useKitTheme } from '@dominevo/viewer-kit'
import React, { useEffect, useMemo, useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { Cursor } from './Cursor.js'
import { whoOf } from './chat-answerer.js'
import { ChangeCard } from './ChangeCard.js'
import type { AnswerEnd, Answer as ChatAnswer, Exchange } from './chat-model.js'
import { answerText } from './chat-model.js'
import { failureNote, type NoteAction } from './chat-notes.js'
import { HomeResultView, isAbove } from './HomeResults.js'
import { cardsOf, type HomeLook, resultsOf } from './home-looks.js'
import { useDateLocale } from './kit-parts.js'
import { LookLines } from './LookLines.js'
import { Markup } from './markup/Markup.js'
import { passedOverText } from './own/own-words.js'
import { type SpokenActions, SpokenActionsContext } from './markup/markup-actions.js'
import { NoteCard } from './NoteCard.js'
import { MESSAGE_TEXT, SPACING, TYPOGRAPHY } from './tokens.js'
import { type ChatText, sentence, useChatText } from './use-chat-text.js'
import { useDeviceNoun } from './use-device-noun.js'
import { useNotePlace } from './use-note-place.js'
import { usePassed } from './use-passed.js'
import { useStable } from './use-stable.js'

/** After this long without a word, say why it takes time. */
const SLOW_MS = 3_000

const takesNoAnswer = (): void => undefined

/** What the note under an answer that did not come leads to, besides asking again. */
export type AnswerStep = Exclude<NoteAction, 'retry'>

export interface AnswerProps {
  readonly answer: ChatAnswer
  /** What was looked at in the home for it. */
  readonly looks: readonly HomeLook[]
  /** Where the changes it proposes are, by their token. */
  readonly cards: Exchange['cards']
  readonly onCard: (token: string, confirm: boolean) => void
  /** Only on the last answer, and only while nothing is being written. */
  readonly onRedo?: () => void
  readonly onStep: (step: AnswerStep) => void
  readonly onMenu: () => void
  readonly onCopy: () => void
  readonly onLooks: () => void
}

function useSlow(since: number | null): boolean {
  const [slowSince, setSlowSince] = useState<number | null>(null)
  useEffect(() => {
    if (since === null) return undefined
    const left = Math.max(0, since + SLOW_MS - Date.now())
    const timer = setTimeout(() => setSlowSince(since), left)
    return () => clearTimeout(timer)
  }, [since])
  return since !== null && slowSince === since
}

/** Who wrote it: the model by its name where the hub gave one, and where it is. */
function byLine(
  text: ChatText,
  { reach, model, service }: Extract<AnswerEnd, { kind: 'done' }>,
  { device, seconds }: { readonly device: string; readonly seconds: string },
): string {
  const who = whoOf(reach)
  if (who === 'device' || model === null)
    return text(`chat.by.${who}`, { device, seconds, service: service ?? text('chat.home.online') })
  if (who === 'hub') return text('chat.by.model.hub', { model, seconds })
  return service === null
    ? text('chat.by.model.online', { model, seconds })
    : text('chat.by.model.service', { model, service, seconds })
}

interface EndLineProps {
  readonly end: AnswerEnd
  readonly onRedo: (() => void) | undefined
}

/** The small line under an answer. */
function EndLine({ end, onRedo }: EndLineProps): React.JSX.Element | null {
  const { colors } = useKitTheme()
  const text = useChatText()
  const device = useDeviceNoun()
  const locale = useDateLocale()
  const muted = [styles.line, { color: colors.foregroundMuted }]
  if (end.kind === 'failed') return null
  if (end.kind === 'stopped')
    return (
      <View testID="chat-stopped" style={styles.row}>
        <Text style={[styles.lineText, { color: colors.foregroundMuted }]}>
          {onRedo === undefined ? text('chat.stopped') : `${text('chat.stopped')} · `}
        </Text>
        {onRedo === undefined ? null : (
          <Pressable
            testID="chat-redo"
            accessibilityRole="button"
            hitSlop={SPACING.xl}
            onPress={onRedo}
          >
            <Text style={[styles.lineText, styles.redo, { color: colors.primary }]}>
              {text('chat.redo')}
            </Text>
          </Pressable>
        )}
      </View>
    )
  const seconds = (end.durationMs / 1000).toLocaleString(locale, {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  })
  return (
    <>
      {end.truncated ? (
        <Text testID="chat-truncated" style={muted}>
          {text('chat.truncated')}
        </Text>
      ) : null}
      {end.droppedTurns > 0 ? (
        <Text testID="chat-dropped" style={muted}>
          {text('chat.dropped', { count: end.droppedTurns })}
        </Text>
      ) : null}
      {end.homeLeftOut === null ? null : (
        <Text testID="chat-left-out" style={muted}>
          {text(`chat.leftOut.${end.homeLeftOut}`)}
        </Text>
      )}
      <Text testID="chat-by" style={muted}>
        {sentence(byLine(text, end, { device, seconds }))}
      </Text>
      {(end.passedOver ?? []).map((one) => (
        <Text key={one.name} testID="chat-passed-over" style={muted}>
          {passedOverText(text, one)}
        </Text>
      ))}
    </>
  )
}

export function Answer(props: AnswerProps): React.JSX.Element {
  const { answer, looks, cards, onCard, onRedo, onStep, onMenu, onCopy, onLooks } = props
  const { colors } = useKitTheme()
  const text = useChatText()
  const locale = useDateLocale()
  const place = useNotePlace()
  const slow = useSlow(answer.phase === 'waiting' ? answer.since : null)
  const words = answerText(answer)
  const ended = answer.phase === 'ended'
  const failed = answer.phase === 'ended' && answer.end.kind === 'failed' ? answer.end : null
  usePassed(failed?.limit ?? null)
  const act = (action: NoteAction): void => (action === 'retry' ? onRedo?.() : onStep(action))
  const parts = answer.phase === 'waiting' ? [] : answer.parts
  const redoable = onRedo !== undefined
  // Only under a finished answer: they would move at every word of a growing one.
  const results = useMemo(() => (ended ? resultsOf(looks) : []), [ended, looks])
  // An answer that was stopped or did not come asks for nothing.
  const proposed = answer.phase === 'ended' && answer.end.kind === 'done' ? cardsOf(looks) : []
  // The person is being asked something: the wait is theirs, and nothing is being written.
  const held = answer.phase === 'waiting' && answer.since === null
  const looking = !ended && looks.some(({ state }) => state === 'looking')
  const copyLabel = text('chat.copy')
  const redoLabel = text('chat.redo')
  const onSpoken = useStable((name: string) => (name === 'redo' ? onRedo?.() : onCopy()))
  // The same object until the answer ends: every block of it is drawn again with another one.
  const spoken = useMemo<SpokenActions>(
    () =>
      ended
        ? {
            accessibilityActions: [
              { name: 'copy', label: copyLabel },
              ...(redoable ? [{ name: 'redo', label: redoLabel }] : []),
            ],
            onAccessibilityAction: ({ nativeEvent }) => onSpoken(nativeEvent.actionName),
          }
        : {},
    [ended, redoable, copyLabel, redoLabel, onSpoken],
  )
  return (
    <View style={styles.root} aria-busy={!ended} testID="chat-answer">
      <LookLines looks={looks} ended={ended} onOpen={onLooks} />
      {results.filter(isAbove).map((look) => (
        <HomeResultView key={look.id} look={look} />
      ))}
      {words === '' && (ended || looking || held) ? null : (
        <Pressable
          testID="chat-answer-text"
          // A screen reader goes from block to block, each with the actions of the answer.
          accessible={false}
          focusable={false}
          disabled={!ended}
          onLongPress={onMenu}
          style={styles.words}
        >
          {parts.length === 0 ? (
            <Text style={MESSAGE_TEXT}>
              <Cursor />
            </Text>
          ) : (
            <SpokenActionsContext value={spoken}>
              {parts.map((part, index) => (
                <Markup key={index} text={part.text} open={!ended && index === parts.length - 1} />
              ))}
            </SpokenActionsContext>
          )}
        </Pressable>
      )}
      {results
        .filter((look) => !isAbove(look))
        .map((look) => (
          <HomeResultView key={look.id} look={look} />
        ))}
      {proposed.map(({ id, proposal }) => {
        if (proposal?.kind === 'past') {
          const { change, ending } = proposal
          return (
            <ChangeCard
              key={id}
              change={change}
              card={{ kind: 'past', ending }}
              onAnswer={takesNoAnswer}
            />
          )
        }
        if (proposal?.kind !== 'change')
          return (
            <Text
              key={id}
              testID="chat-change-unknown"
              style={[styles.line, { color: colors.foregroundMuted }]}
            >
              {text('chat.change.update')}
            </Text>
          )
        const { token, change } = proposal
        const card = cards[token]
        return card === undefined ? null : (
          <ChangeCard
            key={id}
            change={change}
            card={card}
            onAnswer={(confirm) => onCard(token, confirm)}
          />
        )
      })}
      {slow && looks.length === 0 ? (
        <Text testID="chat-slow" style={[styles.line, { color: colors.foregroundMuted }]}>
          {text('chat.waiting')}
        </Text>
      ) : null}
      {answer.phase === 'ended' ? <EndLine end={answer.end} onRedo={onRedo} /> : null}
      {failed === null ? null : (
        <View style={styles.note}>
          <NoteCard
            testID="chat-failed"
            note={failureNote({ ...failed, partial: words !== '' }, Date.now(), locale, place)}
            onAction={onRedo === undefined ? undefined : act}
          />
        </View>
      )}
    </View>
  )
}

const LINE_TEXT = { fontSize: TYPOGRAPHY.size.sm, lineHeight: SPACING.xl } as const

const styles = StyleSheet.create({
  root: { gap: SPACING.sm },
  words: { marginHorizontal: SPACING.sm, gap: SPACING.lg },
  line: {
    marginLeft: SPACING.sm,
    marginRight: SPACING['2xl'],
    ...LINE_TEXT,
  },
  lineText: LINE_TEXT,
  row: { flexDirection: 'row', marginLeft: SPACING.sm, marginRight: SPACING['2xl'] },
  redo: { fontWeight: TYPOGRAPHY.weight.bold },
  note: { marginTop: SPACING.md },
})
