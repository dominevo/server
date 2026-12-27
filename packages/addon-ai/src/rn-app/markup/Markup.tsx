/**
 * Markup — an answer written in Markdown, drawn block by block. While it grows only its last block is drawn again
 * (`blocks.ts` says why the others cannot change), and at most ten times a second.
 */
import { useKitTheme } from '@dominevo/viewer-kit'
import React, { memo, useMemo } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { MESSAGE_TEXT, SPACING } from '../tokens.js'
import { type Block, parseBlocks } from './blocks.js'
import { CodeBox } from './CodeBox.js'
import { SUBTITLE_TEXT, TITLE_TEXT } from './look.js'
import { TableBox } from './TableBox.js'
import { usePaced } from './use-paced.js'
import { Words } from './Words.js'

interface BlockProps {
  readonly block: Block
  /** Inside this many lists. */
  readonly level: number
  /** Inside a quote. */
  readonly quoted: boolean
}

type ListBlock = Extract<Block, { kind: 'list' }>

function List({
  block: { start, items },
  level,
  quoted,
}: BlockProps & { readonly block: ListBlock }): React.JSX.Element {
  const { colors } = useKitTheme()
  const color = quoted ? colors.foregroundMuted : colors.foreground
  const digits = start === null ? 1 : String(start + items.length - 1).length
  const width = MARKER_WIDTH + (digits - 1) * DIGIT_WIDTH
  return (
    <View style={styles.list}>
      {items.map((blocks, index) => (
        <View key={index} style={styles.item}>
          <Text
            aria-hidden={start === null}
            style={[
              MESSAGE_TEXT,
              start === null ? styles.bullet : null,
              styles.marker,
              { width, color },
            ]}
          >
            {start === null ? (level === 0 ? '•' : '◦') : `${start + index}.`}
          </Text>
          <View style={styles.itemBlocks}>
            <Blocks blocks={blocks} level={level + 1} quoted={quoted} />
          </View>
        </View>
      ))}
    </View>
  )
}

function DrawnBlock({ block, level, quoted }: BlockProps): React.JSX.Element {
  const { colors } = useKitTheme()
  const color = quoted ? colors.foregroundMuted : colors.foreground
  switch (block.kind) {
    case 'paragraph':
      return <Words source={block.text} open={block.open} style={[MESSAGE_TEXT, { color }]} />
    case 'heading':
      return (
        <Words
          heading
          source={block.text}
          open={block.open}
          style={[block.level <= 2 ? TITLE_TEXT : SUBTITLE_TEXT, styles.heading, { color }]}
        />
      )
    case 'code':
      return <CodeBox {...block} />
    case 'table':
      return <TableBox table={block} />
    case 'rule':
      return <View style={[styles.rule, { backgroundColor: colors.border }]} />
    case 'quote':
      return (
        <View testID="markup-quote" style={[styles.quote, { borderColor: colors.border }]}>
          <Blocks blocks={block.blocks} level={level} quoted />
        </View>
      )
    case 'list':
      return <List block={block} level={level} quoted={quoted} />
  }
}

/** The parser makes new blocks each time: the same words are the same block. */
const BlockView = memo(
  DrawnBlock,
  (before, now) =>
    before.level === now.level &&
    before.quoted === now.quoted &&
    (before.block === now.block || JSON.stringify(before.block) === JSON.stringify(now.block)),
)

interface BlocksProps extends Omit<BlockProps, 'block'> {
  readonly blocks: readonly Block[]
}

/** A block keeps its place while others come after it: the place is its key. */
function Blocks({ blocks, level, quoted }: BlocksProps): React.ReactNode {
  return (
    <>
      {blocks.map((block, index) => (
        <BlockView key={index} block={block} level={level} quoted={quoted} />
      ))}
    </>
  )
}

export interface MarkupProps {
  readonly text: string
  /** Still being written. */
  readonly open: boolean
}

export const Markup = memo(function Markup({ text, open }: MarkupProps): React.JSX.Element {
  const shown = usePaced(text, open)
  const blocks = useMemo(() => parseBlocks(shown, open), [shown, open])
  return (
    <View style={styles.root}>
      <Blocks blocks={blocks} level={0} quoted={false} />
    </View>
  )
})

/** Where the words of a list begin: one digit and its point. */
const MARKER_WIDTH = SPACING.xl + SPACING.md
const DIGIT_WIDTH = SPACING.md + SPACING.xs
const QUOTE_LINE = 3

const styles = StyleSheet.create({
  root: { gap: SPACING.lg },
  // Closer to what it names than to what comes before.
  heading: { marginBottom: -SPACING.sm },
  list: { gap: SPACING.xs },
  item: { flexDirection: 'row' },
  // The sign alone is larger, on the same line as the words.
  bullet: { fontSize: TITLE_TEXT.fontSize },
  marker: { paddingLeft: SPACING.sm },
  itemBlocks: { flex: 1, gap: SPACING.xs },
  quote: { borderLeftWidth: QUOTE_LINE, paddingLeft: SPACING.lg, gap: SPACING.md },
  rule: { height: 1 },
})
