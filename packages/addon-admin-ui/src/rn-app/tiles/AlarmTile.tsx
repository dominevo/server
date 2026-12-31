/** The modes of an alarm in a grid. A choice is never sent from here: it is always asked. */
import type { ReactElement } from 'react'
import { Pressable, Text, View } from 'react-native'
import type { GridSize } from '../../dashboards/model/layout'
import { AlarmModeButton } from './AlarmModeButton'
import { IconCircle } from './IconCircle'
import { useTileLook } from './look'
import { openerActions, StatusMark, TitleRow } from './parts'
import { isBlind, labelOf, mayCommand, toneOf } from './rules'
import { TileBox } from './TileBox'
import type { TileActions, TileState, TileTone } from './types'

const COLUMNS = 3
const HEAD_ICON = 36

export interface AlarmModeData {
  /** The tile offers nothing that brings the panel there. */
  readonly fixed?: boolean
  readonly id: string
  readonly label: string
  readonly current: boolean
  /** Its picture, where the alarm is in the control style. */
  readonly icon?: string
}

export interface AlarmTileData extends Omit<TileState, 'asks'> {
  readonly size: GridSize
  readonly title: string
  /** The state of the alarm in words. */
  readonly line: string
  readonly modes: readonly AlarmModeData[]
  /** The control style: the device's own icon over a button for each mode, as large as fits. */
  readonly control?: { readonly icon: string; readonly tone: TileTone }
}

interface AlarmTileProps extends Pick<TileActions, 'onAsk' | 'onLongPress' | 'openLabel'> {
  readonly data: AlarmTileData
}

const rowsOf = <T,>(items: readonly T[], columns: number): readonly (readonly T[])[] =>
  Array.from({ length: Math.ceil(items.length / columns) }, (_, row) =>
    items.slice(row * columns, (row + 1) * columns),
  )

/** Two beside each other where the tile is narrow; else all of them, up to four, or three. */
const columnsOf = ({ control, size, modes }: AlarmTileData): number => {
  if (!control) return COLUMNS
  if (size.w < 4) return 2
  return modes.length > 4 ? COLUMNS : modes.length
}

export function AlarmTile({ data, onAsk, onLongPress, openLabel }: AlarmTileProps): ReactElement {
  const { colors, spacing } = useTileLook()
  const mode = (one: AlarmModeData): ReactElement => {
    const current = one.current && !isBlind(data)
    const choose = !current && one.fixed !== true && mayCommand(data) && onAsk
    return (
      <AlarmModeButton
        key={one.id}
        label={one.label}
        spoken={labelOf(one.label, data.statusWord)}
        current={current}
        onPress={choose ? () => onAsk({ kind: 'choose', id: one.id }) : undefined}
        onLongPress={onLongPress}
        openLabel={openLabel}
        {...(one.icon !== undefined && { icon: one.icon })}
      />
    )
  }
  const columns = columnsOf(data)
  const rows = rowsOf(data.modes, columns).map((row) => (
    <View
      key={row[0]?.id}
      style={{ flexDirection: 'row', gap: spacing.md, ...(data.control && { flex: 1 }) }}
    >
      {row.map(mode)}
      {Array.from({ length: columns - row.length }, (_, at) => (
        <View key={at} style={{ flex: 1 }} />
      ))}
    </View>
  ))
  return (
    <TileBox size={data.size}>
      <View
        style={{
          flex: 1,
          padding: spacing.lg,
          gap: spacing.md,
          opacity: data.stale === true ? 0.55 : 1,
        }}
      >
        {data.control ? (
          <ControlHead data={data} onLongPress={onLongPress} openLabel={openLabel} />
        ) : (
          <TitleRow
            state={data}
            title={data.title}
            note={data.line}
            noteColor={isBlind(data) ? undefined : colors.success}
          />
        )}
        {rows}
      </View>
    </TileBox>
  )
}

/** The icon of the alarm, its name and its state. */
function ControlHead({
  data,
  onLongPress,
  openLabel,
}: Omit<AlarmTileProps, 'onAsk'>): ReactElement {
  const { colors, spacing, typography } = useTileLook()
  const marked = data.alarmed ? 'alarmed-words' : undefined
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={labelOf(data.title, data.line, data.statusWord)}
      onPress={onLongPress}
      onLongPress={onLongPress}
      {...openerActions(onLongPress, openLabel)}
      style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}
    >
      <IconCircle
        icon={data.control?.icon ?? ''}
        tone={toneOf(data, data.control?.tone ?? 'neutral')}
        side={HEAD_ICON}
      />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text
          testID={marked}
          numberOfLines={1}
          style={{
            color: data.alarmed ? colors.danger : colors.foreground,
            fontSize: typography.size.md,
            fontWeight: typography.weight.bold,
          }}
        >
          {data.title}
        </Text>
        <Text
          testID={marked}
          numberOfLines={1}
          style={{
            color: data.alarmed ? colors.danger : colors.foregroundMuted,
            fontSize: typography.size.sm,
          }}
        >
          {data.line}
        </Text>
      </View>
      <StatusMark state={data} />
    </Pressable>
  )
}
