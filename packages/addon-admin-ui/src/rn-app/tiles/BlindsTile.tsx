/** One or two blinds side by side, each opening what is behind it at a press. */
import type { ReactElement } from 'react'
import { Pressable, Text, View } from 'react-native'
import type { GridSize } from '../../dashboards/model/layout'
import { BlindPicture } from './BlindPicture'
import { useTileLook } from './look'
import { openerActions, TitleRow } from './parts'
import { commandOf, isBlind, knownOf, labelOf } from './rules'
import { TileBox } from './TileBox'
import type { TileState } from './types'

const PICTURE_HEIGHT = 95

export interface BlindData {
  readonly id: string
  readonly name: string
  readonly open: number | null
  /** Its position in words, or why there is none. */
  readonly line: string
}

export interface BlindsTileData extends TileState {
  readonly size: GridSize
  readonly title: string
  readonly blinds: readonly BlindData[]
}

interface BlindsTileProps {
  readonly data: BlindsTileData
  readonly onOpen?: (id: string) => void
  /** The main command of the cover: a press on a picture, where one is offered. */
  readonly onPress?: () => void
  /** Opens the sheet of the cover; it commands nothing. */
  readonly onLongPress?: () => void
  readonly openLabel?: string
}

/** Under a picture: which blind it is; where there is one, the title says that, so where it stands. */
function under(data: BlindsTileData, blind: BlindData): string {
  if (data.blinds.length > 1) return blind.name
  return isBlind(data) ? '' : blind.line
}

export function BlindsTile(props: BlindsTileProps): ReactElement {
  const { data, onOpen, onPress, onLongPress, openLabel } = props
  const command = commandOf(data, undefined, { kind: 'press' }, onPress)
  const { colors, spacing, typography } = useTileLook()
  return (
    <TileBox size={data.size}>
      <View style={{ flex: 1, padding: spacing.lg, gap: spacing.md }}>
        {/* Why there is no picture, in words: an empty window says nothing. */}
        <TitleRow
          title={data.title}
          note={isBlind(data) ? data.blinds[0]?.line : undefined}
          state={data}
        />
        <View
          style={{ flexDirection: 'row', gap: spacing.md, opacity: data.stale === true ? 0.55 : 1 }}
        >
          {data.blinds.map((blind) => (
            <Pressable
              key={blind.id}
              accessibilityRole="button"
              accessibilityLabel={labelOf(blind.name, blind.line, data.statusWord)}
              onPress={command ?? (onOpen && (() => onOpen(blind.id)))}
              onLongPress={onLongPress}
              {...openerActions(onLongPress, openLabel)}
              style={{ flex: 1, minWidth: 0, gap: spacing.sm }}
            >
              <BlindPicture open={knownOf(data, blind.open)} height={PICTURE_HEIGHT} />
              <Text
                numberOfLines={1}
                style={{ color: colors.foregroundMuted, fontSize: typography.size.sm }}
              >
                {under(data, blind)}
              </Text>
            </Pressable>
          ))}
        </View>
      </View>
    </TileBox>
  )
}
