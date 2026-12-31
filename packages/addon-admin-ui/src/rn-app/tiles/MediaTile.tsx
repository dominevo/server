/** What a player plays: its cover, the two lines, the buttons that fit. */
import { Icon, useAuthHeaders, useHubUrl } from '@dominevo/viewer-kit'
import { type ReactElement, useState } from 'react'
import { Image, Pressable, Text, View } from 'react-native'
import { IconCircle } from './IconCircle'
import { useTileLook } from './look'
import { openerActions, StatusMark, TOUCH } from './parts'
import { commandOf, isBlind, labelOf, toneOf } from './rules'
import { TileBox } from './TileBox'
import type { TileActions, TileData } from './types'

const COVER = 58
const SMALL_COVER = 44

export interface MediaButtonData {
  readonly id: string
  readonly icon: string
  readonly label: string
}

export interface MediaTileData extends TileData {
  /** As the hub gives it: absolute, or a path on it. */
  readonly coverUri?: string
  readonly buttons: readonly MediaButtonData[]
}

interface MediaTileProps extends Pick<TileActions, 'onLongPress' | 'openLabel' | 'onAsk'> {
  readonly data: MediaTileData
  readonly onButton?: (id: string) => void
}

export function MediaTile({
  data,
  onButton,
  onLongPress,
  onAsk,
  openLabel,
}: MediaTileProps): ReactElement {
  const { colors, radius, spacing, typography } = useTileLook()
  const narrow = data.size.w < 4
  const side = narrow ? SMALL_COVER : COVER
  const hubUrl = useHubUrl()
  const headersOf = useAuthHeaders()
  // The address of a cover may have expired: its place is then the icon of the player.
  const [broken, setBroken] = useState<string>()
  const asked = isBlind(data) || data.coverUri === undefined ? undefined : hubUrl(data.coverUri)
  const cover = asked === broken ? undefined : asked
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
          paddingLeft: spacing.lg,
          paddingRight: spacing.sm,
          opacity: data.stale === true ? 0.55 : 1,
        }}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={labelOf(data.name, data.line, data.statusWord)}
          onPress={onLongPress}
          disabled={!onLongPress}
          onLongPress={onLongPress}
          {...openerActions(onLongPress, openLabel)}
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
                source={{ uri: cover, headers: headersOf(cover) }}
                onError={() => setBroken(cover)}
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
        <StatusMark state={data} />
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
              accessibilityLabel={labelOf(one.label, data.statusWord)}
              accessibilityState={{ disabled: !run }}
              disabled={!run}
              onPress={run}
              style={{
                width: TOUCH,
                height: TOUCH,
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
