/**
 * ChangeCard — a change of the home an answer proposes, and the person's yes or no to it (planning#1665, D1294). What
 * it shows is the hub's, and so is how it ended: "done" is never said before the hub said it.
 */
import { Icon, useKitTheme } from '@dominevo/viewer-kit'
import React, { useEffect, useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import type { CardState } from './chat-model.js'
import type { ChangeEnding, HomeChange } from './home-looks.js'
import { type CardEnding, type CardTone, cardEnding, cardWords } from './home-words.js'
import { Button, useDateLocale } from './kit-parts.js'
import { SMALL_TEXT } from './markup/look.js'
import { ICON, RADIUS, SPACING, TYPOGRAPHY } from './tokens.js'
import { useChatText } from './use-chat-text.js'

/** The hub no longer takes an answer: nothing was changed. */
const EXPIRED = { result: { end: 'gone', atMs: null, failed: [] }, maybe: false } as const

function useOver(until: number | null): boolean {
  const [over, setOver] = useState<number | null>(null)
  useEffect(() => {
    if (until === null) return undefined
    const timer = setTimeout(() => setOver(until), Math.max(0, until - Date.now()))
    return () => clearTimeout(timer)
  }, [until])
  return until !== null && over === until
}

/** Of a chat opened again: how it ended, `null` when nobody answered. It takes no answer. */
export interface PastCard {
  readonly kind: 'past'
  readonly ending: ChangeEnding | null
}

export interface ChangeCardProps {
  readonly change: HomeChange
  readonly card: CardState | PastCard
  readonly onAnswer: (confirm: boolean) => void
}

export function ChangeCard({ change, card, onAnswer }: ChangeCardProps): React.JSX.Element {
  const { colors } = useKitTheme()
  const text = useChatText()
  const locale = useDateLocale()
  // After a yes that was not heard the hub is asked how it went, however late.
  const over = useOver(card.kind === 'waiting' && !card.unheard ? card.until : null)
  const { icon, title, detail } = cardWords(text, change, locale)
  const ended =
    card.kind === 'ended' ? card : card.kind === 'past' ? card.ending : over ? EXPIRED : null
  const unanswered: CardEnding | null =
    card.kind === 'past'
      ? { tone: 'quiet', icon: 'clock', words: text('chat.change.end.past') }
      : null
  const ending = ended === null ? unanswered : cardEnding(text, ended, locale)
  const unheard = card.kind === 'waiting' && card.unheard
  const busy = card.kind === 'answering' ? card.confirm : null
  const tones: Readonly<Record<CardTone, string>> = {
    good: colors.success,
    quiet: colors.foregroundMuted,
    bad: colors.danger,
  }
  const muted = [styles.small, { color: colors.foregroundMuted }]
  return (
    <View
      testID="chat-change"
      style={[
        styles.card,
        { backgroundColor: colors.backgroundElevated, borderColor: colors.border },
      ]}
    >
      <View style={styles.row}>
        <Icon name={icon} size={ICON.lg} color={colors.foregroundMuted} />
        <View style={styles.words}>
          <Text
            testID="chat-change-title"
            style={[SMALL_TEXT, styles.title, { color: colors.foreground }]}
          >
            {title}
          </Text>
          {detail === '' ? null : (
            <Text testID="chat-change-detail" style={muted}>
              {detail}
            </Text>
          )}
          {change.unseen ? (
            <Text testID="chat-change-unseen" style={muted}>
              {text('chat.change.unseen')}
            </Text>
          ) : null}
        </View>
      </View>
      {ending === null ? (
        <>
          {unheard ? (
            <Text testID="chat-change-unheard" style={[styles.small, { color: colors.danger }]}>
              {text('chat.change.unheard')}
            </Text>
          ) : null}
          <View style={styles.actions}>
            {/* After a yes that may have been carried out, a no would promise what it cannot. */}
            {unheard ? null : (
              <Button
                testID="chat-change-no"
                kind="secondary"
                size="lg"
                grow
                busy={busy === false}
                disabled={busy === true}
                label={text('chat.change.no')}
                onPress={() => onAnswer(false)}
              />
            )}
            <Button
              testID="chat-change-yes"
              size="lg"
              grow
              busy={busy === true}
              disabled={busy === false}
              label={text(unheard ? 'chat.change.again' : 'chat.change.yes')}
              onPress={() => onAnswer(true)}
            />
          </View>
        </>
      ) : (
        <View testID="chat-change-ending" aria-live="polite" style={styles.ending}>
          <Icon name={ending.icon} size={ICON.md} color={tones[ending.tone]} />
          <Text
            style={[
              styles.small,
              styles.words,
              { color: ending.tone === 'bad' ? colors.foreground : tones[ending.tone] },
            ]}
          >
            {ending.words}
          </Text>
        </View>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  card: {
    marginHorizontal: SPACING.sm,
    marginTop: SPACING.sm,
    marginBottom: SPACING.sm,
    borderWidth: 1,
    borderRadius: RADIUS.lg,
    padding: SPACING.xl,
    gap: SPACING.lg,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: SPACING.lg },
  words: { flex: 1 },
  title: { fontWeight: TYPOGRAPHY.weight.medium },
  small: { fontSize: TYPOGRAPHY.size.sm, lineHeight: SPACING.xl },
  actions: { flexDirection: 'row', gap: SPACING.lg },
  ending: { flexDirection: 'row', alignItems: 'center', gap: SPACING.md },
})
