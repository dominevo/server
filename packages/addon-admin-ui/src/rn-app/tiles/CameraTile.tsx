/**
 * The picture of a camera. A still, live when the person taps; the kit's picture never wakes a camera
 * on battery by itself, so only that tap may.
 */
import type { KitCameraLive, KitCameraPictureState } from '@dominevo/viewer-kit'
import { type ReactElement, useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import type { GridSize } from '../../dashboards/model/layout'
import { KitCameraPicture } from '../kit-parts'
import { useTileLook } from './look'
import { isBlind, labelOf } from './rules'
import { TileBox } from './TileBox'
import type { TileActions, TileState } from './types'

export interface CameraTileData extends TileState {
  readonly size: GridSize
  readonly deviceId: number
  readonly name: string
  readonly live: KitCameraLive
  /** Why there is no picture, when the camera is unknown or not answering. */
  readonly line: string
  /** What to say for a state of the picture that is worth a word: asleep, not available. */
  readonly stateWords: Partial<Readonly<Record<KitCameraPictureState, string>>>
}

interface CameraTileProps extends Pick<TileActions, 'onPress' | 'onLongPress'> {
  readonly data: CameraTileData
}

export function CameraTile({ data, onPress, onLongPress }: CameraTileProps): ReactElement {
  const { colors, radius, spacing, typography } = useTileLook()
  const [playing, setPlaying] = useState(false)
  const [state, setState] = useState<KitCameraPictureState>('still')
  const blind = isBlind(data)
  const word = blind ? data.line : data.stateWords[state]
  const label = labelOf(data.name, word, data.statusWord)
  // A tap may wake a camera: not from who may only look.
  const tappable = !blind && data.live !== 'never' && data.readOnly !== true
  // Where a tap plays nothing, or the picture plays already, it does what the page gives it.
  const press = tappable && state !== 'live' ? () => setPlaying(true) : onPress
  return (
    <TileBox size={data.size}>
      {blind ? null : (
        <View
          style={{
            position: 'absolute',
            top: 0,
            right: 0,
            bottom: 0,
            left: 0,
            opacity: data.stale === true ? 0.55 : 1,
          }}
        >
          <KitCameraPicture
            deviceId={data.deviceId}
            live={data.live}
            playing={playing}
            onPlayingChange={setPlaying}
            accessibilityLabel={label}
            onStatusChange={(status) => setState(status.state)}
          />
        </View>
      )}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ disabled: !press && !onLongPress }}
        onPress={press}
        onLongPress={onLongPress}
        style={{ flex: 1, padding: spacing.lg, alignItems: 'flex-start' }}
      >
        <View
          style={{
            borderRadius: radius.pill,
            overflow: 'hidden',
            paddingHorizontal: spacing.lg,
            paddingVertical: spacing.sm,
            maxWidth: '100%',
          }}
        >
          <View
            style={{
              position: 'absolute',
              top: 0,
              right: 0,
              bottom: 0,
              left: 0,
              backgroundColor: colors.scrim,
            }}
          />
          <Text
            numberOfLines={1}
            style={{
              color: colors.onPicture,
              fontSize: typography.size.sm,
              fontWeight: typography.weight.bold,
            }}
          >
            {data.name}
          </Text>
        </View>
        {word === undefined ? null : (
          <View
            style={{
              position: 'absolute',
              top: 0,
              right: 0,
              bottom: 0,
              left: 0,
              alignItems: 'center',
              justifyContent: 'center',
              padding: spacing.lg,
              pointerEvents: 'none',
            }}
          >
            {/* Over the picture's own colour where there is one, over the tile where there is none. */}
            <Text
              testID="camera-word"
              numberOfLines={2}
              style={{
                color: blind ? colors.foregroundMuted : colors.onPicture,
                fontSize: typography.size.md,
                fontWeight: typography.weight.medium,
                textAlign: 'center',
              }}
            >
              {word}
            </Text>
          </View>
        )}
      </Pressable>
    </TileBox>
  )
}
