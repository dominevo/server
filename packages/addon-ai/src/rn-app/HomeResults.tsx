/** HomeResults — what the home answered, drawn from the hub's own figures: never from what a model wrote of them. */
import { useKitTheme } from '@dominevo/viewer-kit'
import React, { useContext, useMemo } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import type { DeviceRow, Figure, HomeLook, HomeResult } from './home-looks.js'
import {
  deviceDetail,
  homeTable,
  kindIcon,
  noPictureWords,
  shownFigures,
  takenText,
  unreadLine,
} from './home-words.js'
import { StatTile, useDateLocale } from './kit-parts.js'
import { safeHref } from './markup/href.js'
import { SMALL_TEXT } from './markup/look.js'
import { useMarkupActions } from './markup/markup-actions.js'
import { TableBox } from './markup/TableBox.js'
import { CameraPictures } from './CameraPictures.js'
import { type CardRow, RowCard } from './RowCard.js'
import { SPACING, TYPOGRAPHY } from './tokens.js'
import { useChatText } from './use-chat-text.js'
import { HomeSwitchesContext } from './use-home-switches.js'

function Devices({ rows }: { readonly rows: readonly DeviceRow[] }): React.JSX.Element {
  const text = useChatText()
  const locale = useDateLocale()
  const switches = useContext(HomeSwitchesContext)
  const shown = (row: DeviceRow): CardRow => {
    const { deviceId, name, kind } = row
    const plain = { id: String(deviceId), icon: kindIcon(kind), title: name }
    const on = row.control ? (switches.on(deviceId) ?? row.state === 'on') : null
    if (on === null) return { ...plain, detail: deviceDetail(text, row, locale) }
    // Off, a light has no brightness, whatever it had when it was asked.
    const now = { ...row, state: on ? 'on' : 'off', reading: on ? row.reading : null }
    return {
      ...plain,
      detail: deviceDetail(text, now, locale),
      toggle: {
        on,
        busy: switches.busy(deviceId),
        onChange: (next) => switches.set({ deviceId, name }, next),
      },
    }
  }
  return <RowCard testID="chat-devices" rows={rows.map(shown)} />
}

/** Two on a line; a word, or the last one alone, has the whole of it. */
function linesOf<T extends { readonly wide: boolean }>(figures: readonly T[]): readonly T[][] {
  return figures.reduce<T[][]>((lines, figure) => {
    const last = lines.at(-1)
    const joins = last?.length === 1 && !figure.wide && last[0]?.wide === false
    return joins ? [...lines.slice(0, -1), [...last, figure]] : [...lines, [figure]]
  }, [])
}

function Figures({ values }: { readonly values: readonly Figure[] }): React.JSX.Element {
  const text = useChatText()
  const { colors } = useKitTheme()
  const locale = useDateLocale()
  const shown = shownFigures(text, values, locale)
  return (
    <View testID="chat-values" style={styles.figures}>
      {shown.line === null ? null : (
        <Text testID="chat-values-line" style={[SMALL_TEXT, { color: colors.foreground }]}>
          {shown.line}
        </Text>
      )}
      {linesOf(shown.figures).map((line, index) => (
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

/** The pictures were never kept, and a new one would be of another moment. */
function PastPictures({
  cameras,
}: {
  readonly cameras: Extract<HomeResult, { type: 'past-pictures' }>['cameras']
}): React.JSX.Element {
  const text = useChatText()
  const locale = useDateLocale()
  const detail = ({ picture, takenAt, why }: (typeof cameras)[number]): string => {
    if (picture === 'none') return noPictureWords(text, why)
    const taken = takenAt === null ? '' : `${takenText(takenAt, locale)} · `
    return `${taken}${text('chat.camera.past')}`
  }
  return (
    <RowCard
      testID="chat-past-pictures"
      rows={cameras.map((camera) => ({
        id: String(camera.deviceId),
        icon: kindIcon('camera'),
        title: camera.name,
        detail: detail(camera),
      }))}
    />
  )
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
    case 'pictures':
      return <CameraPictures block={block} />
    case 'past-pictures':
      return <PastPictures cameras={block.cameras} />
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
          {text(
            block?.type === 'pictures' || block?.type === 'past-pictures'
              ? 'chat.camera.more'
              : 'chat.result.more',
            {
              count: more,
            },
          )}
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

/** A table and the pictures of the cameras stand above the words, the rest under them. */
export const isAbove = ({ block }: HomeLook): boolean =>
  block?.type === 'table' || block?.type === 'pictures' || block?.type === 'past-pictures'

const styles = StyleSheet.create({
  result: {
    marginHorizontal: SPACING.sm,
    marginTop: SPACING.sm,
    marginBottom: SPACING.sm,
    gap: SPACING.md,
  },
  figures: { gap: SPACING.md },
  line: { flexDirection: 'row', gap: SPACING.md },
  small: { fontSize: TYPOGRAPHY.size.sm, lineHeight: SPACING.xl },
  credit: { alignSelf: 'flex-start' },
  source: { textDecorationLine: 'underline' },
})
