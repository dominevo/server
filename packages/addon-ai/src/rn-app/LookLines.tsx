/**
 * LookLines — what is being looked at in the home, a line each, and once the answer is there one line for all of it
 * that opens the list. What the person may not see, or could not be read, keeps a line of its own.
 */
import { Icon, useKitTheme } from '@dominevo/viewer-kit'
import React from 'react'
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native'
import type { HomeLook } from './home-looks.js'
import { lookedAt, lookingAt, lookName, notProposed } from './home-words.js'
import { ICON, SPACING, TYPOGRAPHY } from './tokens.js'
import { useChatText } from './use-chat-text.js'

/** Why a change is not proposed, in the hub's word: the answer may say it otherwise. */
function NotProposed({ words }: { readonly words: string }): React.JSX.Element {
  const { colors } = useKitTheme()
  return (
    <View testID="chat-not-proposed" style={styles.line}>
      <View style={styles.sign}>
        <Icon name="triangle-alert" size={ICON.sm} color={colors.warning} />
      </View>
      <Text style={[styles.words, { color: colors.foregroundMuted }]}>{words}</Text>
    </View>
  )
}

interface LineProps {
  readonly look: HomeLook
}

function Line({ look }: LineProps): React.JSX.Element {
  const { colors } = useKitTheme()
  const text = useChatText()
  const looking = look.state === 'looking'
  const bad = look.state === 'refused' || look.state === 'failed'
  const what = lookName(text, look)
  return (
    <View testID={`chat-look-${look.state}`} style={styles.line}>
      <View style={styles.sign}>
        {looking ? (
          <ActivityIndicator size="small" color={colors.primary} />
        ) : (
          <Icon
            name={bad ? 'triangle-alert' : 'check'}
            size={ICON.sm}
            color={bad ? colors.warning : colors.foregroundMuted}
          />
        )}
      </View>
      <Text style={[styles.words, { color: looking ? colors.foreground : colors.foregroundMuted }]}>
        {looking
          ? lookingAt(text, look.function)
          : bad
            ? text(`chat.looked.${look.state}`, { what })
            : what}
      </Text>
    </View>
  )
}

export interface LookLinesProps {
  readonly looks: readonly HomeLook[]
  readonly ended: boolean
  /** Shows all that was looked at. */
  readonly onOpen: () => void
}

export function LookLines({ looks, ended, onOpen }: LookLinesProps): React.JSX.Element | null {
  const { colors } = useKitTheme()
  const text = useChatText()
  if (looks.length === 0) return null
  if (!ended)
    return (
      <View testID="chat-looks" style={styles.lines}>
        {looks.map((look) => (
          <Line key={look.id} look={look} />
        ))}
      </View>
    )
  // The answer is over: what was still being looked at was not looked at.
  // A proposed change has its card.
  const done = looks.filter(({ state, proposal }) => state === 'done' && proposal === null)
  const no = [...new Set(looks.map((look) => notProposed(text, look)))].filter(
    (words) => words !== null,
  )
  const bad = looks.filter(({ state }) => state === 'refused' || state === 'failed')
  if (done.length + bad.length + no.length === 0) return null
  return (
    <View testID="chat-looks" style={styles.lines}>
      {done.length === 0 ? null : (
        <Pressable
          testID="chat-looked"
          accessibilityRole="button"
          accessibilityHint={text('chat.looked.hint')}
          hitSlop={SPACING.md}
          style={styles.line}
          onPress={onOpen}
        >
          <View style={styles.sign}>
            <Icon name="check" size={ICON.sm} color={colors.foregroundMuted} />
          </View>
          <Text style={[styles.words, { color: colors.foregroundMuted }]}>
            {text('chat.looked.line', { what: lookedAt(text, done) })}
          </Text>
          <Icon name="chevron-right" size={ICON.sm} color={colors.foregroundMuted} />
        </Pressable>
      )}
      {no.map((words) => (
        <NotProposed key={words} words={words} />
      ))}
      {bad.map((look) => (
        <Line key={look.id} look={look} />
      ))}
    </View>
  )
}

const styles = StyleSheet.create({
  lines: { gap: SPACING.md, marginHorizontal: SPACING.sm, marginBottom: SPACING.sm },
  line: { flexDirection: 'row', alignItems: 'center', gap: SPACING.sm, alignSelf: 'flex-start' },
  // The small wheel of the system is wider than a sign: both have its room, and the words begin together.
  sign: { width: SPACING.xl + SPACING.sm, alignItems: 'center' },
  words: { flexShrink: 1, fontSize: TYPOGRAPHY.size.sm, lineHeight: SPACING.xl },
})
