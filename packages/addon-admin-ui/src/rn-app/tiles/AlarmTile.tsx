/** The modes of an alarm in a grid. A choice is never sent from here: it is always asked. */
import type { ReactElement } from 'react'
import { View } from 'react-native'
import type { GridSize } from '../../dashboards/model/layout'
import { AlarmModeButton } from './AlarmModeButton'
import { useTileLook } from './look'
import { TitleRow } from './parts'
import { isBlind, labelOf, mayCommand } from './rules'
import { TileBox } from './TileBox'
import type { TileActions, TileState } from './types'

const COLUMNS = 3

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
      />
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
