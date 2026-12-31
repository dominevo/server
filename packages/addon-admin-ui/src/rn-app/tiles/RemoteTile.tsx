/**
 * The remote of a player as a tile of four by four: its name and state, which open its sheet, and
 * under them the keys. The keys are not inside anything pressable, so a finger held on one opens
 * nothing. A layout taller than the tile is not cut: the sheet, which scrolls, is offered instead.
 */
import { type ReactElement, useState } from 'react'
import { type LayoutChangeEvent, Pressable, Text, View } from 'react-native'
import { Button } from '../kit-parts'
import { DeviceRemote } from '../remote/DeviceRemote'
import { useCovered } from './covered'
import { useTileLook } from './look'
import { openerActions, TitleRow, TOUCH } from './parts'
import { labelOf } from './rules'
import { TileBox } from './TileBox'
import type { TileActions, TileData } from './types'

export interface RemoteTileData extends TileData {
  readonly deviceId: number
  readonly openWords: string
}

interface RemoteTileProps extends Pick<TileActions, 'onLongPress' | 'openLabel'> {
  readonly data: RemoteTileData
}

const heightOf = (event: LayoutChangeEvent): number => event.nativeEvent.layout.height

export function RemoteTile({ data, onLongPress, openLabel }: RemoteTileProps): ReactElement {
  const { colors, spacing, typography } = useTileLook()
  const [room, setRoom] = useState<number | null>(null)
  const [keys, setKeys] = useState<number | null>(null)
  // Under a sheet or a question the keys go: a held one ends, and the tile keeps its size.
  const covered = useCovered()
  const tooTall = room !== null && keys !== null && keys > room
  return (
    <TileBox size={data.size}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={labelOf(data.name, data.line, data.statusWord)}
        onPress={onLongPress}
        disabled={!onLongPress}
        onLongPress={onLongPress}
        {...openerActions(onLongPress, openLabel)}
        style={{ minHeight: TOUCH, justifyContent: 'center', paddingHorizontal: spacing.lg }}
      >
        <TitleRow
          title={data.name}
          note={data.line}
          noteColor={data.tone === 'accent' ? colors.primary : undefined}
          state={data}
        />
      </Pressable>
      <View
        testID="remote-room"
        onLayout={(event) => setRoom(heightOf(event))}
        style={{
          flex: 1,
          justifyContent: 'center',
          overflow: 'hidden',
          paddingHorizontal: spacing.md,
        }}
      >
        {data.stale === true ? (
          <Text
            style={{
              color: colors.foregroundMuted,
              fontSize: typography.size.sm,
              textAlign: 'center',
            }}
          >
            {data.statusWord}
          </Text>
        ) : null}
        {tooTall ? (
          onLongPress && <Button label={data.openWords} kind="secondary" onPress={onLongPress} />
        ) : covered ? null : (
          <View testID="remote-keys" onLayout={(event) => setKeys(heightOf(event))}>
            <DeviceRemote deviceId={data.deviceId} off={data.stale === true} />
          </View>
        )}
      </View>
    </TileBox>
  )
}
