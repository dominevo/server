/**
 * Answer — one answer: waiting for the first words, growing, or ended with a line that says how. The text grows without
 * a live region, or a screen reader would read it all again at every piece; `SpokenStatus` says when it is ready.
 */
import { useKitTheme } from '@dominevo/viewer-kit'
import React, { useEffect, useState } from 'react'
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native'
import { whoOf } from './chat-answerer.js'
import type { AnswerEnd, Answer as ChatAnswer } from './chat-model.js'
import { answerText } from './chat-model.js'
import { failureNote, type NoteAction } from './chat-notes.js'
import { useDateLocale } from './kit-parts.js'
import { NoteCard } from './NoteCard.js'
import { MESSAGE_TEXT, RADIUS, SPACING, TYPOGRAPHY } from './tokens.js'
import { sentence, useChatText } from './use-chat-text.js'
import { useDeviceNoun } from './use-device-noun.js'
import { usePassed } from './use-passed.js'

/** After this long without a word, say why it takes time. */
const SLOW_MS = 3_000

export interface AnswerProps {
  readonly answer: ChatAnswer
  /** Only on the last answer, and only while nothing is being written. */
  readonly onRedo?: () => void
  readonly onSettings: () => void
  readonly onMenu: () => void
  readonly onCopy: () => void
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
      <Text testID="chat-by" style={muted}>
        {sentence(text(`chat.by.${whoOf(end.reach)}`, { device, seconds }))}
      </Text>
    </>
  )
}

function Cursor(): React.JSX.Element {
  const { colors } = useKitTheme()
  return <View style={[styles.cursor, { backgroundColor: colors.primary }]} />
}

export function Answer(props: AnswerProps): React.JSX.Element {
  const { answer, onRedo, onSettings, onMenu, onCopy } = props
  const { colors } = useKitTheme()
  const text = useChatText()
  const locale = useDateLocale()
  const slow = useSlow(answer.phase === 'waiting' ? answer.since : null)
  const words = answerText(answer)
  const ended = answer.phase === 'ended'
  const failed = answer.phase === 'ended' && answer.end.kind === 'failed' ? answer.end : null
  usePassed(failed?.limit ?? null)
  const act = (action: NoteAction): void => (action === 'retry' ? onRedo?.() : onSettings())
  const actions = [
    { name: 'copy', label: text('chat.copy') },
    ...(onRedo === undefined ? [] : [{ name: 'redo', label: text('chat.redo') }]),
  ]
  return (
    <View style={styles.root} aria-busy={!ended} testID="chat-answer">
      {ended && words === '' ? null : (
        <Pressable
          testID="chat-answer-text"
          accessibilityRole="text"
          focusable={false}
          disabled={!ended}
          accessibilityActions={ended ? actions : []}
          onAccessibilityAction={({ nativeEvent }) =>
            nativeEvent.actionName === 'redo' ? onRedo?.() : onCopy()
          }
          onLongPress={onMenu}
          style={styles.words}
        >
          <Text style={[MESSAGE_TEXT, { color: colors.foreground }]}>
            {words}
            {ended ? null : <Cursor />}
          </Text>
        </Pressable>
      )}
      {slow ? (
        <Text testID="chat-slow" style={[styles.line, { color: colors.foregroundMuted }]}>
          {text('chat.waiting')}
        </Text>
      ) : null}
      {answer.phase === 'ended' ? <EndLine end={answer.end} onRedo={onRedo} /> : null}
      {failed === null ? null : (
        <View style={styles.note}>
          <NoteCard
            testID="chat-failed"
            note={failureNote(
              { ...failed, partial: words !== '' },
              Date.now(),
              locale,
              Platform.OS === 'web',
            )}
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
  words: { marginLeft: SPACING.sm, marginRight: SPACING['2xl'] },
  line: {
    marginLeft: SPACING.sm,
    marginRight: SPACING['2xl'],
    ...LINE_TEXT,
  },
  lineText: LINE_TEXT,
  row: { flexDirection: 'row', marginLeft: SPACING.sm, marginRight: SPACING['2xl'] },
  redo: { fontWeight: TYPOGRAPHY.weight.bold },
  cursor: {
    width: SPACING.md,
    height: TYPOGRAPHY.size.lg,
    marginLeft: SPACING.sm,
    borderRadius: RADIUS.sm / 2,
  },
  note: { marginTop: SPACING.md },
})
