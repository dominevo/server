/** TablePage — a table of an answer on the whole screen: each row a card's line, found by any of its words. */
import {
  EmptyState,
  KitScreenScroll,
  SearchField,
  useHostBack,
  useKitTheme,
} from '@dominevo/viewer-kit'
import React, { useMemo, useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import type { TableBlock } from './markup/blocks.js'
import { findRows, linesOf, linked, spokenRow } from './markup/table.js'
import { Words } from './markup/Words.js'
import { COLUMN_WIDTH, MESSAGE_TEXT, RADIUS, SCREEN_GUTTER, SPACING, TYPOGRAPHY } from './tokens.js'
import { useChatText } from './use-chat-text.js'

export interface TablePageProps {
  readonly table: TableBlock
  readonly onClose: () => void
}

export function TablePage({ table, onClose }: TablePageProps): React.JSX.Element {
  const { colors } = useKitTheme()
  const text = useChatText()
  const [search, setSearch] = useState('')
  const rows = useMemo(() => findRows(table, search), [table, search])
  useHostBack(() => {
    onClose()
    return true
  })
  const muted = [styles.values, { color: colors.foregroundMuted }]
  return (
    <View testID="chat-table" style={[styles.root, { backgroundColor: colors.background }]}>
      <KitScreenScroll
        style={styles.scroll}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
      >
        <SearchField
          testID="chat-table-search"
          value={search}
          onChange={setSearch}
          placeholder={text('chat.table.search')}
        />
        {rows.length === 0 ? (
          <EmptyState fill={false} icon="search" title={text('chat.table.none')} />
        ) : (
          <View
            style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}
          >
            {rows.map((row, index) => {
              const { title, lines } = linesOf(row)
              const whole = !linked(row)
              return (
                <View
                  key={index}
                  testID="chat-table-row"
                  accessible={whole}
                  accessibilityLabel={whole ? spokenRow(table.head, row) : undefined}
                  style={[
                    styles.row,
                    index === 0 ? null : [styles.line, { borderColor: colors.border }],
                  ]}
                >
                  <Words source={title} style={[styles.title, { color: colors.foreground }]} />
                  {lines.map((line, at) => (
                    <Text key={at} style={muted}>
                      {line.map((cell, place) => (
                        <React.Fragment key={place}>
                          {place === 0 ? null : ' · '}
                          <Words source={cell} style={null} />
                        </React.Fragment>
                      ))}
                    </Text>
                  ))}
                </View>
              )
            })}
          </View>
        )}
      </KitScreenScroll>
    </View>
  )
}

const styles = StyleSheet.create({
  /** Over the chat, which stays as it is under it. */
  root: { position: 'absolute', top: 0, bottom: 0, left: 0, right: 0 },
  scroll: { flex: 1 },
  content: {
    width: '100%',
    maxWidth: COLUMN_WIDTH,
    alignSelf: 'center',
    padding: SCREEN_GUTTER,
    paddingTop: SPACING.lg,
    gap: SPACING.lg,
  },
  card: { borderWidth: 1, borderRadius: RADIUS.lg, overflow: 'hidden' },
  row: { paddingHorizontal: SPACING.xl, paddingVertical: SPACING.lg },
  line: { borderTopWidth: 1 },
  title: { ...MESSAGE_TEXT, fontWeight: TYPOGRAPHY.weight.medium },
  values: { fontSize: TYPOGRAPHY.size.sm, lineHeight: SPACING.xl + SPACING.xs },
})
