/** TableBox — a table inside an answer: a grid when it fits, else it scrolls sideways and can be opened. */
import { Icon, useKitTheme } from '@dominevo/viewer-kit'
import React, { useMemo, useState } from 'react'
import { Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native'
import {
  accentInk,
  COLUMN_WIDTH,
  ICON,
  RADIUS,
  SCREEN_GUTTER,
  SPACING,
  TABULAR,
  TYPOGRAPHY,
} from '../tokens.js'
import { useChatText } from '../use-chat-text.js'
import type { Side, TableBlock } from './blocks.js'
import { SMALL_TEXT } from './look.js'
import { useMarkupActions, useSpokenActions } from './markup-actions.js'
import { layoutOf, linked, sidesOf, spokenRow } from './table.js'
import { Words } from './Words.js'

const BORDER = 1

interface RowProps {
  readonly cells: readonly string[]
  readonly sides: readonly Side[]
  readonly widths: readonly number[]
  /** `null`: the row of the names, said with each value. */
  readonly head: readonly string[] | null
}

function Row({ cells, sides, widths, head }: RowProps): React.JSX.Element {
  const { colors } = useKitTheme()
  const spoken = useSpokenActions()
  // A row with a link is read cell by cell: read as one, nobody could reach the link.
  const whole = useMemo(() => head !== null && !linked(cells), [cells, head])
  const style =
    head === null
      ? [styles.name, { color: colors.foregroundMuted }]
      : [SMALL_TEXT, { color: colors.foreground }]
  return (
    <View
      {...(whole ? spoken : {})}
      testID={head === null ? 'markup-table-head' : 'markup-table-row'}
      aria-hidden={head === null}
      accessible={whole}
      accessibilityLabel={whole && head !== null ? spokenRow(head, cells) : undefined}
      style={[
        styles.row,
        head === null
          ? { backgroundColor: colors.backgroundElevated }
          : [styles.line, { borderColor: colors.border }],
      ]}
    >
      {cells.map((cell, column) => {
        const side = sides[column] ?? 'left'
        return (
          <View key={column} style={[styles.cell, { width: widths[column] ?? 0 }]}>
            <Words
              source={cell}
              style={[style, { textAlign: side }, side === 'right' ? TABULAR : null]}
            />
          </View>
        )
      })}
    </View>
  )
}

export function TableBox({ table }: { readonly table: TableBlock }): React.JSX.Element {
  const { colors, mode } = useKitTheme()
  const text = useChatText()
  const { onTable } = useMarkupActions()
  const { width, fontScale } = useWindowDimensions()
  // Until it is laid out: as wide as an answer in this window.
  const [measured, setMeasured] = useState<number | null>(null)
  const answer = Math.min(width, COLUMN_WIDTH) - 2 * SCREEN_GUTTER - 2 * SPACING.sm
  const room = (measured ?? answer) - 2 * BORDER
  const { wide, widths } = useMemo(
    () => layoutOf(table, room, { size: SMALL_TEXT.fontSize * fontScale, padding: SPACING.lg }),
    [table, room, fontScale],
  )
  const sides = useMemo(() => sidesOf(table), [table])
  const { head, rows } = table
  const grid = (
    <View>
      <Row cells={head} sides={sides} widths={widths} head={null} />
      {rows.map((cells, index) => (
        <Row key={index} cells={cells} sides={sides} widths={widths} head={head} />
      ))}
    </View>
  )
  const ink = accentInk(mode, colors)
  return (
    <View
      testID="markup-table"
      onLayout={({ nativeEvent }) => setMeasured(nativeEvent.layout.width)}
      style={[styles.box, { borderColor: colors.border }]}
    >
      {wide ? (
        // scroll-inset-ok: a wide table, sideways inside its box
        <ScrollView horizontal testID="markup-table-scroll">
          {grid}
        </ScrollView>
      ) : (
        grid
      )}
      {wide && !table.open ? (
        <Pressable
          testID="markup-table-open"
          accessibilityRole="button"
          hitSlop={SPACING.sm}
          style={[styles.open, styles.line, { borderColor: colors.border }]}
          onPress={() => onTable(table)}
        >
          <Icon name="maximize-2" size={ICON.sm} color={ink} />
          <Text style={[SMALL_TEXT, styles.openText, { color: ink }]}>
            {text('chat.table.open')}
          </Text>
        </Pressable>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  box: { borderWidth: BORDER, borderRadius: RADIUS.lg, overflow: 'hidden' },
  row: { flexDirection: 'row' },
  line: { borderTopWidth: BORDER },
  cell: { paddingHorizontal: SPACING.lg, paddingVertical: SPACING.md },
  name: { ...SMALL_TEXT, fontSize: TYPOGRAPHY.size.sm, fontWeight: TYPOGRAPHY.weight.bold },
  open: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: SPACING.md,
    paddingVertical: SPACING.md,
  },
  openText: { fontWeight: TYPOGRAPHY.weight.medium },
})
