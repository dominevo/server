/** What a player plays: its cover, the two lines, the buttons that fit. */
import { Icon } from '@dominevo/viewer-kit'
import type { ReactElement } from 'react'
import { ActivityIndicator, Image, Pressable, Text, View } from 'react-native'
import { IconCircle } from './IconCircle'
import { useTileLook } from './look'
import { commandOf, isBlind, labelOf, toneOf } from './rules'
import { TileBox } from './TileBox'
import type { TileActions, TileData } from './types'

const COVER = 58
const SMALL_COVER = 44
/** Drawn narrower than it is pressed: the words beside need the room. */
const BUTTON = 44
const BUTTON_DRAWN = 36

export interface MediaButtonData {
  readonly id: string
  readonly icon: string
  readonly label: string
}

export interface MediaTileData extends TileData {
  readonly coverUri?: string
  readonly coverHeaders?: Readonly<Record<string, string>>
  readonly buttons: readonly MediaButtonData[]
}

interface MediaTileProps extends Pick<TileActions, 'onLongPress' | 'onAsk'> {
  readonly data: MediaTileData
  readonly onButton?: (id: string) => void
}

export function MediaTile({ data, onButton, onLongPress, onAsk }: MediaTileProps): ReactElement {
  const { colors, radius, spacing, typography } = useTileLook()
  const narrow = data.size.w < 4
  const side = narrow ? SMALL_COVER : COVER
  const cover = isBlind(data) ? undefined : data.coverUri
  // A narrow tile has room for the middle button only.
  const middle = Math.floor(data.buttons.length / 2)
  const buttons = narrow ? data.buttons.slice(middle, middle + 1) : data.buttons
  return (
    <TileBox size={data.size}>
      <View
        style={{
          flex: 1,
          flexDirection: 'row',
          alignItems: 'center',
          paddingHorizontal: spacing.lg,
          opacity: data.stale === true ? 0.55 : 1,
        }}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={labelOf(data.name, data.line)}
          onPress={onLongPress}
          onLongPress={onLongPress}
          style={{
            flex: 1,
            minWidth: 0,
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.lg,
          }}
        >
          {cover === undefined ? (
            <IconCircle icon={data.icon} tone={toneOf(data, data.tone)} side={side} />
          ) : (
            <View
              style={{ width: side, height: side, borderRadius: radius.xl, overflow: 'hidden' }}
            >
              <Image
                source={{ uri: cover, headers: data.coverHeaders }}
                style={{ width: side, height: side }}
              />
            </View>
          )}
          <View style={{ flex: 1, minWidth: 0 }}>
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
            <Text
              numberOfLines={1}
              style={{ color: colors.foregroundMuted, fontSize: typography.size.sm }}
            >
              {data.line}
            </Text>
          </View>
        </Pressable>
        {data.status === 'running' ? <ActivityIndicator color={colors.foregroundMuted} /> : null}
        {buttons.map((one) => {
          const run = commandOf(
            data,
            onAsk,
            { kind: 'choose', id: one.id },
            onButton && (() => onButton(one.id)),
          )
          return (
            <Pressable
              key={one.id}
              accessibilityRole="button"
              accessibilityLabel={one.label}
              accessibilityState={{ disabled: !run }}
              disabled={!run}
              onPress={run}
              hitSlop={(BUTTON - BUTTON_DRAWN) / 2}
              style={{
                width: BUTTON_DRAWN,
                height: BUTTON,
                alignItems: 'center',
                justifyContent: 'center',
                opacity: run ? 1 : 0.4,
              }}
            >
              <Icon name={one.icon} size={24} color={colors.foreground} />
            </Pressable>
          )
        })}
      </View>
    </TileBox>
  )
}
