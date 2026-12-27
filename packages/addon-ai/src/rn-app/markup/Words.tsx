/** Words — the text of one block, with its styles and links, in one `Text`: a screen reader reads it as one. */
import { useKitTheme } from '@dominevo/viewer-kit'
import React, { useMemo } from 'react'
import { type StyleProp, StyleSheet, Text, type TextStyle } from 'react-native'
import { Cursor } from '../Cursor.js'
import { accentInk, RADIUS, SPACING, TYPOGRAPHY } from '../tokens.js'
import { type Inline, type InlineStyle, parseInline } from './inline.js'
import { MONO } from './look.js'
import { useMarkupActions, useSpokenActions } from './markup-actions.js'

function Link({ href, children }: Extract<Inline, { kind: 'link' }>): React.JSX.Element {
  const { colors, mode } = useKitTheme()
  const { onLink } = useMarkupActions()
  const open = (): void => onLink(href)
  return (
    <Text
      testID="markup-link"
      accessibilityRole="link"
      onPress={open}
      onKeyDown={({ nativeEvent }) => {
        if (nativeEvent.key === 'Enter') open()
      }}
      style={[styles.link, { color: accentInk(mode, colors) }]}
    >
      <Pieces nodes={children} />
    </Text>
  )
}

function Code({ text }: { readonly text: string }): React.JSX.Element {
  const { colors } = useKitTheme()
  return <Text style={[styles.code, { backgroundColor: colors.backgroundElevated }]}>{text}</Text>
}

function Piece({ node }: { readonly node: Inline }): React.ReactNode {
  switch (node.kind) {
    case 'text':
      return node.text
    case 'break':
      return '\n'
    case 'code':
      return <Code text={node.text} />
    case 'link':
      return <Link {...node} />
    default:
      return (
        <Text style={STYLES[node.kind]}>
          <Pieces nodes={node.children} />
        </Text>
      )
  }
}

/** A piece never moves: its place is its key. */
function Pieces({ nodes }: { readonly nodes: readonly Inline[] }): React.ReactNode {
  return nodes.map((node, index) => <Piece key={index} node={node} />)
}

export interface WordsProps {
  readonly source: string
  /** The answer is being written here. */
  readonly open?: boolean
  readonly heading?: boolean
  readonly style: StyleProp<TextStyle>
}

export function Words({ source, open = false, heading, style }: WordsProps): React.JSX.Element {
  const nodes = useMemo(() => parseInline(source, open), [source, open])
  return (
    <Text
      {...useSpokenActions()}
      accessibilityRole={heading === true ? 'header' : undefined}
      style={style}
    >
      <Pieces nodes={nodes} />
      {open ? <Cursor /> : null}
    </Text>
  )
}

const styles = StyleSheet.create({
  strong: { fontWeight: TYPOGRAPHY.weight.bold },
  emphasis: { fontStyle: 'italic' },
  strike: { textDecorationLine: 'line-through' },
  link: { textDecorationLine: 'underline' },
  // A phone draws no corners and no air around a piece of a text.
  code: {
    ...MONO,
    fontSize: TYPOGRAPHY.size.md,
    borderRadius: RADIUS.sm,
    paddingHorizontal: SPACING.sm,
  },
})
const STYLES: Readonly<Record<InlineStyle, TextStyle>> = styles
