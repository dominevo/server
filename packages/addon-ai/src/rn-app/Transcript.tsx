/** Transcript — the messages and their answers, oldest first. */
import { useKitTheme } from '@dominevo/viewer-kit'
import React, { memo, useLayoutEffect, useRef, useState } from 'react'
import { Pressable, StyleSheet, Text, View, type ViewHandle } from 'react-native'
import { Answer } from './Answer.js'
import type { Exchange } from './chat-model.js'
import { MESSAGE_TEXT, RADIUS, SPACING, TYPOGRAPHY } from './tokens.js'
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

interface Actions {
  readonly onRedo: () => void
  readonly onSettings: () => void
  readonly onMenu: (exchangeId: number) => void
  readonly onCopy: (exchangeId: number) => void
}

/** Drawn again only when its own exchange changes: a finished one never does. The actions must not change. */
const ExchangeRow = memo(function ExchangeRow({
  exchange,
  redoable,
  onRedo,
  onSettings,
  onMenu,
  onCopy,
}: Actions & {
  readonly exchange: Exchange
  readonly redoable: boolean
}): React.JSX.Element {
  return (
    <>
      <Question question={exchange.question} />
      <Answer
        answer={exchange.answer}
        onRedo={redoable ? onRedo : undefined}
        onSettings={onSettings}
        onMenu={() => onMenu(exchange.id)}
        onCopy={() => onCopy(exchange.id)}
      />
    </>
  )
})

/** The most messages drawn at once; the ones before are shown when the person asks. */
const PAGE = 40

export interface TranscriptProps extends Actions {
  readonly exchanges: readonly Exchange[]
  /** The last answer may be written again. */
  readonly redoable: boolean
  /** Earlier messages came in above, this much of them: what the person reads must stay where it is. */
  readonly onEarlier: (height: number) => void
}

/** Mounted once per chat: what the person opened of it is forgotten with it. */
export const Transcript = memo(function Transcript({
  exchanges,
  redoable,
  onEarlier,
  ...actions
}: TranscriptProps): React.JSX.Element {
  const { colors } = useKitTheme()
  const text = useChatText()
  // Once asked for, the earlier messages stay, whatever is added after them.
  const [opened, setOpened] = useState<number | null>(null)
  const first = opened ?? Math.max(0, exchanges.length - PAGE)
  const last = exchanges.at(-1)

  // The messages already there end where they ended, or lower by what came in above them.
  const root = useRef<ViewHandle | null>(null)
  const endedAt = useRef<number | null>(null)
  const openEarlier = (): void => {
    endedAt.current = root.current?.getBoundingClientRect().bottom ?? null
    setOpened(Math.max(0, first - PAGE))
  }
  useLayoutEffect(() => {
    const before = endedAt.current
    endedAt.current = null
    if (before === null || root.current === null) return
    onEarlier(root.current.getBoundingClientRect().bottom - before)
  }, [opened, onEarlier])

  return (
    <View ref={root} style={styles.root}>
      {first === 0 ? null : (
        <Pressable
          testID="chat-earlier"
          accessibilityRole="button"
          hitSlop={SPACING.lg}
          style={styles.earlier}
          onPress={openEarlier}
        >
          <Text style={[styles.earlierText, { color: colors.primary }]}>
            {text('chat.earlier')}
          </Text>
        </Pressable>
      )}
      {exchanges.slice(first).map((exchange) => (
        <ExchangeRow
          key={exchange.id}
          exchange={exchange}
          redoable={redoable && exchange === last}
          {...actions}
        />
      ))}
    </View>
  )
})

const BUBBLE_RADIUS = RADIUS.xl + RADIUS.md

const styles = StyleSheet.create({
  root: { gap: SPACING.xl },
  earlier: { alignSelf: 'center' },
  earlierText: {
    fontSize: TYPOGRAPHY.size.md,
    lineHeight: TYPOGRAPHY.size.xl,
    fontWeight: TYPOGRAPHY.weight.medium,
  },
  question: {
    alignSelf: 'flex-end',
    maxWidth: '80%',
    borderRadius: BUBBLE_RADIUS,
    borderBottomRightRadius: RADIUS.sm,
    paddingHorizontal: SPACING.xl,
    paddingVertical: SPACING.md,
  },
})
