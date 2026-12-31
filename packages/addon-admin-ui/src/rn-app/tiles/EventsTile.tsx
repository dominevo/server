/** A card of what the cameras saw last: pictures in a strip, each with its time under it. */
import { Icon, useAuthHeaders, useHubUrl } from '@dominevo/viewer-kit'
import { type ReactElement, useState } from 'react'
import { Image, Pressable, Text, View } from 'react-native'
import type { GridSize } from '../../dashboards/model/layout'
import { trackPicturePath } from '../../lib/event-media-route'
import { useTileLook } from './look'
import { labelOf } from './rules'
import { TileBox } from './TileBox'
import type { TileState } from './types'

const FILL = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 } as const
const MISSING_ICON = 20

export interface SightingItem {
  readonly key: string
  readonly trackId: string
  readonly deviceId: number
  /** When, and what. */
  readonly caption: string
  /** Where, when the card lists more than one camera. */
  readonly camera?: string
  readonly label: string
}

export interface EventsTileData extends TileState {
  readonly size: GridSize
  readonly name: string
  readonly nameHidden: boolean
  /** The one camera. */
  readonly corner?: string
  /** Why nothing is listed. */
  readonly note?: string
  readonly items: readonly SightingItem[]
  readonly noPicture: string
}

interface EventsTileProps {
  readonly data: EventsTileData
  readonly onPress?: (() => void) | undefined
  readonly onCamera: (deviceId: number) => void
}

interface PictureProps {
  readonly trackId: string
  readonly noPicture: string
}

function Picture({ trackId, noPicture }: PictureProps): ReactElement {
  const { colors, radius } = useTileLook()
  const hubUrl = useHubUrl()
  const headersOf = useAuthHeaders()
  const [missing, setMissing] = useState(false)
  const uri = hubUrl(trackPicturePath(trackId))
  return (
    <View
      style={{
        flex: 1,
        borderRadius: radius.xl,
        overflow: 'hidden',
        backgroundColor: colors.surface,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      {missing ? (
        <View accessible accessibilityRole="image" accessibilityLabel={noPicture}>
          <Icon name="image-off" size={MISSING_ICON} color={colors.foregroundSubtle} />
        </View>
      ) : (
        <Image
          source={{ uri, headers: headersOf(uri) }}
          onError={() => setMissing(true)}
          style={{ ...FILL, width: '100%', height: '100%' }}
        />
      )}
    </View>
  )
}

/** The items in rows of as many as a row holds; a short last row keeps their width. */
function rowsOf(items: readonly SightingItem[], per: number): (SightingItem | null)[][] {
  return Array.from({ length: Math.ceil(items.length / per) }, (_, row) =>
    Array.from({ length: per }, (_, i) => items[row * per + i] ?? null),
  )
}

export function EventsTile({ data, onPress, onCamera }: EventsTileProps): ReactElement {
  const { colors, spacing, typography } = useTileLook()
  const quiet = { color: colors.foregroundMuted, fontSize: typography.size.sm }
  const rows = rowsOf(data.items, data.size.w >= 4 ? 3 : 2)
  const heading = labelOf(data.name, data.corner, data.note, data.statusWord)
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
        {onPress ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={heading}
            onPress={onPress}
            style={FILL}
          />
        ) : null}
        <View
          accessible
          accessibilityLabel={heading}
          style={{ flexDirection: 'row', gap: spacing.md, pointerEvents: 'none' }}
        >
          <Text numberOfLines={1} style={{ ...quiet, flex: 1, fontWeight: typography.weight.bold }}>
            {data.nameHidden ? '' : data.name}
          </Text>
          {data.corner === undefined ? null : (
            <Text numberOfLines={1} style={{ ...quiet, fontWeight: typography.weight.bold }}>
              {data.corner}
            </Text>
          )}
        </View>
        {data.note === undefined ? null : (
          <Text numberOfLines={3} style={{ ...quiet, pointerEvents: 'none' }}>
            {data.note}
          </Text>
        )}
        {rows.map((row, at) => (
          <View
            key={row[0]?.key ?? at}
            style={{ flex: 1, flexDirection: 'row', gap: spacing.md, pointerEvents: 'box-none' }}
          >
            {row.map((one, i) =>
              one === null ? (
                <View key={`blank${String(i)}`} style={{ flex: 1 }} />
              ) : (
                <Pressable
                  key={one.key}
                  accessibilityRole="button"
                  accessibilityLabel={one.label}
                  onPress={() => onCamera(one.deviceId)}
                  style={{ flex: 1, gap: spacing.xs }}
                >
                  <Picture trackId={one.trackId} noPicture={data.noPicture} />
                  <Text numberOfLines={1} style={quiet}>
                    {one.caption}
                  </Text>
                  {one.camera === undefined ? null : (
                    <Text numberOfLines={1} style={quiet}>
                      {one.camera}
                    </Text>
                  )}
                </Pressable>
              ),
            )}
          </View>
        ))}
      </View>
    </TileBox>
  )
}
