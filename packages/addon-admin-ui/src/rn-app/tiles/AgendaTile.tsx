/** A card of what comes next: a bar in the calendar's own colour, the title, when. */
import type { ReactElement } from 'react'
import { Pressable, ScrollView, Text, View } from 'react-native'
import type { GridSize } from '../../dashboards/model/layout'
import { useTileLook } from './look'
import { TOUCH } from './parts'
import { labelOf } from './rules'
import { TileBox } from './TileBox'
import type { TileState } from './types'

const BAR = 4

export interface AgendaRow {
  readonly key: string
  readonly title: string
  readonly when: string
  readonly calendar: string
  /** The calendar's own, as the hub keeps it; the name beside it says the same. */
  readonly color?: string
}

export interface AgendaTileData extends TileState {
  readonly size: GridSize
  readonly name: string
  readonly nameHidden: boolean
  readonly rows: readonly AgendaRow[]
  /** What is not known, or why nothing is listed. */
  readonly note?: string
}

interface AgendaTileProps {
  readonly data: AgendaTileData
  /** A tap on the list, where the widget was set to open a page. */
  readonly onPress?: (() => void) | undefined
  /** A tap on the note, where a read failed. */
  readonly onRetry?: (() => void) | undefined
}

const rowLabel = ({ title, when, calendar }: AgendaRow): string => labelOf(title, when, calendar)

function Row({ row }: { readonly row: AgendaRow }): ReactElement {
  const { colors, radius, spacing, typography } = useTileLook()
  const quiet = { color: colors.foregroundMuted, fontSize: typography.size.sm }
  return (
    <View
      accessible
      accessibilityLabel={rowLabel(row)}
      style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}
    >
      <View
        style={{
          width: BAR,
          alignSelf: 'stretch',
          borderRadius: radius.pill,
          backgroundColor: row.color ?? colors.border,
        }}
      />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text
          numberOfLines={1}
          style={{
            color: colors.foreground,
            fontSize: typography.size.md,
            fontWeight: typography.weight.bold,
          }}
        >
          {row.title}
        </Text>
        <Text numberOfLines={1} style={quiet}>
          {row.calendar}
        </Text>
      </View>
      <Text numberOfLines={1} style={quiet}>
        {row.when}
      </Text>
    </View>
  )
}

export function AgendaTile({ data, onPress, onRetry }: AgendaTileProps): ReactElement {
  const { colors, spacing, typography } = useTileLook()
  const quiet = { color: colors.foregroundMuted, fontSize: typography.size.sm }
  const list = (
    <View style={{ gap: spacing.md }}>
      {data.rows.map((row) => (
        <Row key={row.key} row={row} />
      ))}
    </View>
  )
  const note = data.note === undefined ? null : <Text style={quiet}>{data.note}</Text>
  return (
    <TileBox size={data.size}>
      <View
        style={{
          flex: 1,
          paddingHorizontal: spacing.lg,
          paddingTop: spacing.lg,
          gap: spacing.md,
          opacity: data.stale === true ? 0.55 : 1,
        }}
      >
        <View accessible accessibilityLabel={labelOf(data.name, data.statusWord)}>
          <Text numberOfLines={1} style={{ ...quiet, fontWeight: typography.weight.bold }}>
            {data.nameHidden ? '' : data.name}
          </Text>
        </View>
        {/* scroll-inset-ok: a list bounded by its tile */}
        <ScrollView
          nestedScrollEnabled
          contentContainerStyle={{ gap: spacing.md, paddingBottom: spacing.lg }}
        >
          {onPress ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={labelOf(data.name, ...data.rows.map(rowLabel))}
              onPress={onPress}
            >
              {list}
            </Pressable>
          ) : (
            list
          )}
          {onRetry && data.note !== undefined ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={data.note}
              onPress={onRetry}
              style={{ minHeight: TOUCH, justifyContent: 'center' }}
            >
              {note}
            </Pressable>
          ) : (
            note
          )}
        </ScrollView>
      </View>
    </TileBox>
  )
}
