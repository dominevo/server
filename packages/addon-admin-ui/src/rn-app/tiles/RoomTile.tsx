/** A room as a card: its name, how it is, one button for its lights and one for its blinds. */
import type { ReactElement } from 'react'
import { Pressable, Text, View } from 'react-native'
import type { GridSize } from '../../dashboards/model/layout'
import type { TileAsk } from '../../dashboards/model/tile-ask'
import { IconCircle } from './IconCircle'
import { useTileLook } from './look'
import { labelOf } from './rules'
import { TileBox } from './TileBox'
import type { TileState } from './types'

const BUTTON = 44
const ICON = 36
const FILL = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 } as const

export interface RoomTileData extends TileState {
  readonly size: GridSize
  readonly name: string
  /** Read out only. */
  readonly nameHidden: boolean
  readonly icon?: string
  /** How it is, then how many lights are on. */
  readonly lines: readonly string[]
  /** One press for every light; `lit` while one is on. */
  readonly lamps?: {
    readonly lit: boolean
    readonly label: string
    readonly asks: readonly { readonly deviceId: number; readonly ask: TileAsk }[]
  }
  readonly shades?: { readonly label: string; readonly deviceIds: readonly number[] }
}

interface RoomTileProps {
  readonly data: RoomTileData
  /** A press on the card itself. */
  readonly onPress?: () => void
  readonly openLabel?: string
  readonly onButton?: (id: string) => void
}

interface RoomButtonProps {
  readonly icon: string
  readonly label: string
  readonly lit: boolean
  readonly onPress: (() => void) | undefined
}

function RoomButton({ icon, label, lit, onPress }: RoomButtonProps): ReactElement {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !onPress }}
      disabled={!onPress}
      onPress={onPress}
    >
      <IconCircle icon={icon} tone={lit ? 'accent' : 'neutral'} side={BUTTON} />
    </Pressable>
  )
}

export function RoomTile({ data, onPress, openLabel, onButton }: RoomTileProps): ReactElement {
  const { colors, spacing, typography } = useTileLook()
  const { lamps, shades } = data
  const press = (id: string): (() => void) | undefined => onButton && (() => onButton(id))
  return (
    <TileBox size={data.size}>
      <View
        testID={`room-${data.name}`}
        style={{
          flex: 1,
          padding: spacing.lg,
          justifyContent: 'space-between',
          opacity: data.stale === true ? 0.55 : 1,
        }}
      >
        {/* Behind what is said and pressed: the card is a button of its own, never around others. */}
        {onPress ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={openLabel}
            onPress={onPress}
            style={FILL}
          />
        ) : null}
        {/* Read in one piece, the name with it even where it is not drawn. */}
        <View
          accessible
          accessibilityLabel={labelOf(data.name, ...data.lines, data.statusWord)}
          style={{ flexDirection: 'row', gap: spacing.md, pointerEvents: 'none' }}
        >
          <View style={{ flex: 1, minWidth: 0, gap: spacing.xs }}>
            {data.nameHidden ? null : (
              <Text
                numberOfLines={1}
                style={{
                  color: colors.foreground,
                  fontSize: typography.size.lg,
                  fontWeight: typography.weight.bold,
                }}
              >
                {data.name}
              </Text>
            )}
            {data.lines.map((line) => (
              <Text
                key={line}
                numberOfLines={2}
                style={{ color: colors.foregroundMuted, fontSize: typography.size.sm }}
              >
                {line}
              </Text>
            ))}
          </View>
          {data.icon === undefined ? null : (
            <IconCircle icon={data.icon} tone="neutral" side={ICON} />
          )}
        </View>
        <View style={{ flexDirection: 'row', gap: spacing.md, pointerEvents: 'box-none' }}>
          {lamps ? (
            <RoomButton
              icon="lightbulb"
              label={labelOf(lamps.label, data.statusWord)}
              lit={lamps.lit}
              // A value read a while ago commands nothing.
              onPress={data.stale === true ? undefined : press('lamps')}
            />
          ) : null}
          {shades ? (
            <RoomButton icon="blinds" label={shades.label} lit={false} onPress={press('shades')} />
          ) : null}
        </View>
      </View>
    </TileBox>
  )
}
