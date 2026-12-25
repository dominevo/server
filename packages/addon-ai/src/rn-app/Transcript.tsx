/** Transcript — the messages and their answers, oldest first. */
import { useKitTheme } from '@dominevo/viewer-kit'
import React from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { Answer } from './Answer.js'
import { answerText, type ChatState, canRedo, type Exchange } from './chat-model.js'
import { MESSAGE_TEXT, RADIUS, SPACING } from './tokens.js'
import { useChatText } from './use-chat-text.js'

function Question({ question }: { readonly question: string }): React.JSX.Element {
  const { colors, mode } = useKitTheme()
  const text = useChatText()
  const backgroundColor = mode === 'dark' ? colors.neutralFill : colors.border
  return (
    <View style={[styles.question, { backgroundColor }]}>
      <Text
        selectable
        accessibilityLabel={text('chat.said', { text: question })}
        style={[MESSAGE_TEXT, { color: colors.foreground }]}
      >
        {question}
      </Text>
    </View>
  )
}

export interface TranscriptProps {
  readonly state: ChatState
  readonly onRedo: () => void
  readonly onSettings: () => void
  readonly onMenu: (exchange: Exchange) => void
  readonly onCopy: (text: string) => void
}

export function Transcript(props: TranscriptProps): React.JSX.Element {
  const { state, onRedo, onSettings, onMenu, onCopy } = props
  const redoable = canRedo(state) ? state.exchanges.at(-1)?.id : undefined
  return (
    <View style={styles.root}>
      {state.exchanges.map((exchange) => (
        <React.Fragment key={exchange.id}>
          <Question question={exchange.question} />
          <Answer
            answer={exchange.answer}
            onRedo={exchange.id === redoable ? onRedo : undefined}
            onSettings={onSettings}
            onMenu={() => onMenu(exchange)}
            onCopy={() => onCopy(answerText(exchange.answer))}
          />
        </React.Fragment>
      ))}
    </View>
  )
}

const BUBBLE_RADIUS = RADIUS.xl + RADIUS.md

const styles = StyleSheet.create({
  root: { gap: SPACING.xl },
  question: {
    alignSelf: 'flex-end',
    maxWidth: '80%',
    borderRadius: BUBBLE_RADIUS,
    borderBottomRightRadius: RADIUS.sm,
    paddingHorizontal: SPACING.xl,
    paddingVertical: SPACING.md,
  },
})
