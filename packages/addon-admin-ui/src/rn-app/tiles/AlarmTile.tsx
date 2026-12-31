/** The modes of an alarm in a grid. A choice is never sent from here: it is always asked. */
import type { ReactElement } from 'react'
import { Pressable, Text, View } from 'react-native'
import type { GridSize } from '../../dashboards/model/layout'
import { useTileLook } from './look'
import { openerActions, TitleRow } from './parts'
import { isBlind, labelOf, mayCommand } from './rules'
import { TileBox } from './TileBox'
import type { TileActions, TileState } from './types'

const COLUMNS = 3
const MODE_HEIGHT = 44

export interface AlarmModeData {
  /** The tile offers nothing that brings the panel there. */
  readonly fixed?: boolean
  readonly id: string
  readonly label: string
  readonly current: boolean
}

export interface AlarmTileData extends Omit<TileState, 'asks'> {
  readonly size: GridSize
  readonly title: string
  /** The state of the alarm in words. */
  readonly line: string
  readonly modes: readonly AlarmModeData[]
}

interface AlarmTileProps extends Pick<TileActions, 'onAsk' | 'onLongPress' | 'openLabel'> {
  readonly data: AlarmTileData
}

const rowsOf = <T,>(items: readonly T[]): readonly (readonly T[])[] =>
  Array.from({ length: Math.ceil(items.length / COLUMNS) }, (_, row) =>
    items.slice(row * COLUMNS, (row + 1) * COLUMNS),
  )

export function AlarmTile({ data, onAsk, onLongPress, openLabel }: AlarmTileProps): ReactElement {
  const { colors, radius, spacing, typography } = useTileLook()
  const mode = (one: AlarmModeData): ReactElement => {
    const current = one.current && !isBlind(data)
    const choose = !current && one.fixed !== true && mayCommand(data) && onAsk
    return (
      <Pressable
        key={one.id}
        accessibilityRole="button"
        accessibilityLabel={labelOf(one.label, data.statusWord)}
        accessibilityState={{ selected: current, disabled: !choose }}
        disabled={!choose}
        onPress={choose ? () => onAsk({ kind: 'choose', id: one.id }) : undefined}
        onLongPress={onLongPress}
        {...openerActions(onLongPress, openLabel)}
        style={{
          flex: 1,
          minWidth: 0,
          height: MODE_HEIGHT,
          borderRadius: radius.xl,
          overflow: 'hidden',
          alignItems: 'center',
          justifyContent: 'center',
          paddingHorizontal: spacing.sm,
          opacity: current || choose ? 1 : 0.5,
        }}
      >
        <View
          style={{
            position: 'absolute',
            top: 0,
            right: 0,
            bottom: 0,
            left: 0,
            backgroundColor: current ? colors.success : colors.surfaceHover,
            opacity: current ? 0.24 : 1,
          }}
        />
        <Text
          numberOfLines={1}
          style={{
            color: current ? colors.success : colors.foreground,
            fontSize: typography.size.sm,
            fontWeight: typography.weight.bold,
          }}
        >
          {one.label}
        </Text>
      </Pressable>
    )
  }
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
        <TitleRow
          state={data}
          title={data.title}
          note={data.line}
          noteColor={isBlind(data) ? undefined : colors.success}
        />
        {rowsOf(data.modes).map((row) => (
          <View key={row[0]?.id} style={{ flexDirection: 'row', gap: spacing.md }}>
            {row.map(mode)}
            {Array.from({ length: COLUMNS - row.length }, (_, at) => (
              <View key={at} style={{ flex: 1 }} />
            ))}
          </View>
        ))}
      </View>
    </TileBox>
  )
}
