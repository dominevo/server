/** HomeResults — what the home answered, drawn from the hub's own figures: never from what a model wrote of them. */
import { useKitTheme } from '@dominevo/viewer-kit'
import React, { useMemo } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import type { DeviceRow, Figure, HomeLook, HomeResult } from './home-looks.js'
import { deviceDetail, homeTable, kindIcon, shownFigure, unreadLine } from './home-words.js'
import { StatTile, useDateLocale } from './kit-parts.js'
import { safeHref } from './markup/href.js'
import { useMarkupActions } from './markup/markup-actions.js'
import { TableBox } from './markup/TableBox.js'
import { RowCard } from './RowCard.js'
import { SPACING, TYPOGRAPHY } from './tokens.js'
import { useChatText } from './use-chat-text.js'

function Devices({ rows }: { readonly rows: readonly DeviceRow[] }): React.JSX.Element {
  const text = useChatText()
  const locale = useDateLocale()
  return (
    <RowCard
      testID="chat-devices"
      rows={rows.map((row) => ({
        id: String(row.deviceId),
        icon: kindIcon(row.kind),
        title: row.name,
        detail: deviceDetail(text, row, locale),
      }))}
    />
  )
}

/** Two on a line; a word has a line of its own. */
function linesOf<T extends { readonly wide: boolean }>(figures: readonly T[]): readonly T[][] {
  return figures.reduce<T[][]>((lines, figure) => {
    const last = lines.at(-1)
    const joins = last?.length === 1 && !figure.wide && last[0]?.wide === false
    return joins ? [...lines.slice(0, -1), [...last, figure]] : [...lines, [figure]]
  }, [])
}

function Figures({ values }: { readonly values: readonly Figure[] }): React.JSX.Element {
  const text = useChatText()
  const locale = useDateLocale()
  return (
    <View testID="chat-values" style={styles.figures}>
      {linesOf(values.map((value) => shownFigure(text, value, locale))).map((line, index) => (
        <View key={index} style={styles.line}>
          {line.map(({ label, value, unit }) => (
            <StatTile
              key={label}
              testID="chat-value"
              label={label}
              value={value}
              {...(unit === undefined ? {} : { unit })}
            />
          ))}
          {line.length === 1 && line[0]?.wide === false ? <View style={styles.empty} /> : null}
        </View>
      ))}
    </View>
  )
}

function Table({
  block,
}: {
  readonly block: Extract<HomeResult, { type: 'table' }>
}): React.JSX.Element {
  const text = useChatText()
  const locale = useDateLocale()
  const table = useMemo(() => homeTable(text, block, locale), [text, block, locale])
  return <TableBox table={table} />
}

function Block({ block }: { readonly block: HomeResult }): React.JSX.Element {
  const { colors } = useKitTheme()
  const text = useChatText()
  switch (block.type) {
    case 'devices':
      return <Devices rows={block.rows} />
    case 'values':
      return <Figures values={block.values} />
    case 'table':
      return <Table block={block} />
    case 'unknown':
      return (
        <Text
          testID="chat-result-unknown"
          style={[styles.small, { color: colors.foregroundMuted }]}
        >
          {text('chat.result.update')}
        </Text>
      )
  }
}

/** One result, with how much of it is not shown and whose data it is. */
export function HomeResultView({ look }: { readonly look: HomeLook }): React.JSX.Element | null {
  const { colors } = useKitTheme()
  const text = useChatText()
  const { onLink } = useMarkupActions()
  const locale = useDateLocale()
  const { block, more, credit, unread } = look
  if (block === null && unread === null) return null
  const href = credit === null ? null : safeHref(credit.url)
  const muted = [styles.small, { color: colors.foregroundMuted }]
  return (
    <View testID="chat-result" style={styles.result}>
      {block === null ? null : <Block block={block} />}
      {more > 0 ? (
        <Text testID="chat-result-more" style={muted}>
          {text('chat.result.more', { count: more })}
        </Text>
      ) : null}
      {unread === null ? null : (
        <Text testID="chat-result-unread" style={muted}>
          {unreadLine(text, unread, locale)}
        </Text>
      )}
      {credit === null ? null : (
        <Pressable
          testID="chat-result-credit"
          accessibilityRole={href === null ? undefined : 'link'}
          disabled={href === null}
          hitSlop={SPACING.md}
          style={styles.credit}
          onPress={() => {
            if (href !== null) onLink(href)
          }}
        >
          <Text style={href === null ? muted : [...muted, styles.source]}>
            {text('chat.result.credit', { source: credit.shortText })}
          </Text>
        </Pressable>
      )}
    </View>
  )
}

/** A table stands above the words, the rest under them. */
export const isAbove = ({ block }: HomeLook): boolean => block?.type === 'table'

const styles = StyleSheet.create({
  result: {
    marginHorizontal: SPACING.sm,
    marginTop: SPACING.sm,
    marginBottom: SPACING.sm,
    gap: SPACING.md,
  },
  figures: { gap: SPACING.md },
  line: { flexDirection: 'row', gap: SPACING.md },
  // As wide as a tile, whose air counts in its share of the line.
  empty: { flex: 1, paddingHorizontal: SPACING.lg },
  small: { fontSize: TYPOGRAPHY.size.sm, lineHeight: SPACING.xl },
  credit: { alignSelf: 'flex-start' },
  source: { textDecorationLine: 'underline' },
})
