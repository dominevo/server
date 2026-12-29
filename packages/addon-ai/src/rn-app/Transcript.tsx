/** Transcript — the messages and their answers, oldest first. */
import { useKitTheme } from '@dominevo/viewer-kit'
import React, { memo, type Ref, useCallback, useLayoutEffect, useRef, useState } from 'react'
import { Platform, Pressable, StyleSheet, Text, View, type ViewHandle } from 'react-native'
import { Answer, type AnswerStep } from './Answer.js'
import type { ChatPhoto, Exchange } from './chat-model.js'
import { SentPhotos } from './SentPhotos.js'
import { MESSAGE_TEXT, RADIUS, SPACING, TYPOGRAPHY } from './tokens.js'
import { useChatText } from './use-chat-text.js'

interface QuestionProps {
  /** Empty: only photos. */
  readonly question: string
  readonly photos: readonly ChatPhoto[]
  readonly ref: Ref<ViewHandle>
}

function Question({ question, photos, ref }: QuestionProps): React.JSX.Element {
  const { colors, mode } = useKitTheme()
  const text = useChatText()
  const backgroundColor = mode === 'dark' ? colors.neutralFill : colors.border
  return (
    <View ref={ref} testID="chat-question" style={styles.said}>
      {photos.length === 0 ? null : <SentPhotos photos={photos} />}
      {question === '' ? null : (
        <View style={[styles.question, { backgroundColor }]}>
          <Text
            selectable
            accessibilityLabel={text('chat.said', { text: question })}
            style={[MESSAGE_TEXT, { color: colors.foreground }]}
          >
            {question}
          </Text>
        </View>
      )}
    </View>
  )
}

interface Actions {
  readonly onRedo: () => void
  readonly onStep: (step: AnswerStep) => void
  readonly onMenu: (exchangeId: number) => void
  readonly onCopy: (exchangeId: number) => void
  readonly onLooks: (exchangeId: number) => void
  /** The person's yes or no to a proposed change. */
  readonly onCard: (token: string, confirm: boolean) => void
}

/** Where each drawn exchange begins, by its id. */
type Places = Map<number, ViewHandle>

interface ExchangeRowProps extends Actions {
  readonly exchange: Exchange
  readonly redoable: boolean
  readonly places: Places
}

/** Drawn again only when its own exchange changes: a finished one never does. The actions must not change. */
const ExchangeRow = memo(function ExchangeRow({
  exchange,
  redoable,
  places,
  onRedo,
  onStep,
  onMenu,
  onCopy,
  onLooks,
  onCard,
}: ExchangeRowProps): React.JSX.Element {
  const { id } = exchange
  const place = useCallback(
    (view: ViewHandle | null) => void (view === null ? places.delete(id) : places.set(id, view)),
    [places, id],
  )
  return (
    <>
      <Question ref={place} question={exchange.question} photos={exchange.photos} />
      <Answer
        answer={exchange.answer}
        looks={exchange.looks}
        cards={exchange.cards}
        onCard={onCard}
        onRedo={redoable ? onRedo : undefined}
        onStep={onStep}
        onMenu={() => onMenu(exchange.id)}
        onCopy={() => onCopy(exchange.id)}
        onLooks={() => onLooks(exchange.id)}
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
  /** On the web: earlier messages came in above, this much of them. */
  readonly onEarlier: (height: number) => void
}

/**
 * Mounted once per chat: what the person opened of it is forgotten with it. No view around it: a phone holds the
 * reading place to a direct child of the scroller.
 */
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

  // A phone keeps the reading place by itself (see `ChatScreen`). A browser at the very top does not: where the first
  // message begins is looked at before and after, whatever else is added in the same moment.
  const [places] = useState<Places>(() => new Map())
  const read = useRef<{ readonly id: number; readonly top: number } | null>(null)
  const openEarlier = (): void => {
    const id = exchanges[first]?.id
    const view = id === undefined ? undefined : places.get(id)
    if (Platform.OS === 'web' && id !== undefined && view !== undefined)
      read.current = { id, top: view.getBoundingClientRect().top }
    setOpened(Math.max(0, first - PAGE))
  }
  useLayoutEffect(() => {
    const before = read.current
    read.current = null
    const view = before === null ? undefined : places.get(before.id)
    if (before === null || view === undefined) return
    onEarlier(view.getBoundingClientRect().top - before.top)
  }, [opened, onEarlier, places])

  return (
    <>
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
          places={places}
          {...actions}
        />
      ))}
    </>
  )
})

const BUBBLE_RADIUS = RADIUS.xl + RADIUS.md

const styles = StyleSheet.create({
  earlier: { alignSelf: 'center' },
  earlierText: {
    fontSize: TYPOGRAPHY.size.md,
    lineHeight: TYPOGRAPHY.size.xl,
    fontWeight: TYPOGRAPHY.weight.medium,
  },
  said: { alignSelf: 'flex-end', alignItems: 'flex-end', maxWidth: '80%', gap: SPACING.md },
  question: {
    borderRadius: BUBBLE_RADIUS,
    borderBottomRightRadius: RADIUS.sm,
    paddingHorizontal: SPACING.xl,
    paddingVertical: SPACING.md,
  },
})
