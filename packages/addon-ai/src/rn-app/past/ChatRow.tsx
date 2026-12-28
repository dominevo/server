/** ChatRow — a kept chat: its title, who answered and when, where a search found its words, and its `⋯`. */
import { Icon, useKitTheme } from '@dominevo/viewer-kit'
import React from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { PAST } from '../kit-parts.js'
import { accentInk, CONTROL, ICON, RADIUS, SCREEN_GUTTER, SPACING, TYPOGRAPHY } from '../tokens.js'
import { useChatText } from '../use-chat-text.js'
import type { Marked } from './chat-search.js'

/** How much of the amber is behind the words found. */
const MARK = 0.22

function MarkedText({ text, from, to }: Marked): React.JSX.Element {
  const { colors, mode } = useKitTheme()
  const mark = {
    color: accentInk(mode, colors),
    backgroundColor: PAST?.withAlpha(colors.primary, MARK),
  }
  return (
    <>
      {text.slice(0, from)}
      <Text testID="chat-past-mark" style={mark}>
        {text.slice(from, to)}
      </Text>
      {text.slice(to)}
    </>
  )
}

export interface ChatRowProps {
  readonly title: string
  readonly detail: string
  /** Where the words looked for are in the title, and in the texts. */
  readonly marked?: Marked | null
  readonly passage?: Marked | null
  readonly first: boolean
  readonly onOpen: () => void
  readonly onMenu: () => void
}

export function ChatRow(props: ChatRowProps): React.JSX.Element {
  const { title, detail, marked, passage, first, onOpen, onMenu } = props
  const { colors } = useKitTheme()
  const text = useChatText()
  const small = [styles.small, { color: colors.foregroundMuted }]
  return (
    <View
      testID="chat-past-row"
      style={[styles.row, first ? null : [styles.line, { borderColor: colors.borderSubtle }]]}
    >
      <Pressable
        testID="chat-past-open"
        accessibilityRole="button"
        style={styles.words}
        onPress={onOpen}
      >
        <Text numberOfLines={1} style={[styles.title, { color: colors.foreground }]}>
          {marked === null || marked === undefined ? title : <MarkedText {...marked} />}
        </Text>
        <Text testID="chat-past-detail" numberOfLines={1} style={small}>
          {detail}
        </Text>
        {passage === null || passage === undefined ? null : (
          <Text testID="chat-past-passage" numberOfLines={1} style={small}>
            <MarkedText {...passage} />
          </Text>
        )}
      </Pressable>
      <Pressable
        testID="chat-past-more"
        accessibilityRole="button"
        accessibilityLabel={text('chat.past.menu', { title })}
        style={styles.more}
        onPress={onMenu}
      >
        <Icon name="ellipsis" size={ICON.lg} color={colors.foregroundMuted} />
      </Pressable>
    </View>
  )
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  line: { borderTopWidth: 1 },
  words: {
    flex: 1,
    paddingLeft: SCREEN_GUTTER,
    paddingVertical: SPACING.lg,
    gap: SPACING.xs,
    borderRadius: RADIUS.lg,
  },
  title: { fontSize: TYPOGRAPHY.size.md, fontWeight: TYPOGRAPHY.weight.regular },
  small: { fontSize: TYPOGRAPHY.size.sm, lineHeight: SPACING.xl },
  more: {
    width: CONTROL.lg + SPACING.md,
    minHeight: CONTROL.lg,
    alignItems: 'center',
    justifyContent: 'center',
  },
})
