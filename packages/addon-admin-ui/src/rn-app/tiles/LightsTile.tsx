/** The lights of a room as circles: a press switches one, a long press opens it. */
import type { ReactElement } from 'react'
import { Pressable, ScrollView, Text, View } from 'react-native'
import type { GridSize } from '../../dashboards/model/layout'
import { IconCircle } from './IconCircle'
import { useTileLook } from './look'
import { TitleRow } from './parts'
import { commandOf, isBlind, labelOf } from './rules'
import { TileBox } from './TileBox'
import type { TileActions, TileState, TileTone } from './types'

const CIRCLE = 54
const CELL = 72
/** As many lamps as this share the width in equal columns; more are a strip that scrolls. */
const EVEN_UP_TO = 3

export interface LampData {
  /** Nothing is offered on it: a press does nothing. */
  readonly fixed?: boolean
  readonly id: string
  readonly name: string
  readonly icon: string
  readonly lit: 'on' | 'dim' | 'off' | 'unknown'
  /** Its state in words. */
  readonly line: string
}

export interface LightsTileData extends TileState {
  readonly size: GridSize
  readonly title: string
  /** How many are on, in words; empty where that is not known. */
  readonly summary: string
  readonly lamps: readonly LampData[]
}

interface LightsTileProps extends Pick<TileActions, 'onAsk'> {
  readonly data: LightsTileData
  readonly onToggle?: (id: string) => void
  readonly onOpen?: (id: string) => void
}

const TONES: Readonly<Record<LampData['lit'], TileTone>> = {
  on: 'accent',
  dim: 'accentDim',
  off: 'neutral',
  unknown: 'neutral',
}

export function LightsTile({ data, onToggle, onOpen, onAsk }: LightsTileProps): ReactElement {
  const { colors, spacing, typography } = useTileLook()
  const even = data.lamps.length <= EVEN_UP_TO
  return (
    <TileBox size={data.size}>
      <View style={{ flex: 1, paddingTop: spacing.lg, gap: spacing.xl }}>
        <View style={{ paddingHorizontal: spacing.lg }}>
          <TitleRow
            state={data}
            title={data.title}
            // With nothing known it says why, never how many are on.
            note={isBlind(data) ? data.lamps[0]?.line : data.summary}
            noteColor={isBlind(data) ? undefined : colors.primary}
          />
        </View>
        {/* scroll-inset-ok: a horizontal strip */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{
            paddingHorizontal: spacing.md,
            gap: spacing.md,
            flexGrow: 1,
            justifyContent: 'space-between',
          }}
          // In equal columns there is nothing to scroll.
          scrollEnabled={!even}
        >
          {data.lamps.map((lamp) => {
            const state = lamp.lit === 'unknown' ? { ...data, status: 'unknown' as const } : data
            const toggle = commandOf(
              state,
              onAsk,
              { kind: 'choose', id: lamp.id },
              onToggle && lamp.fixed !== true ? () => onToggle(lamp.id) : undefined,
            )
            return (
              <Pressable
                key={lamp.id}
                accessibilityRole="button"
                accessibilityLabel={labelOf(lamp.name, lamp.line, data.statusWord)}
                accessibilityState={{ disabled: !toggle && !onOpen }}
                onPress={toggle}
                onLongPress={onOpen && (() => onOpen(lamp.id))}
                style={{
                  ...(even ? { flex: 1 } : { width: CELL }),
                  alignItems: 'center',
                  gap: spacing.md,
                  opacity: data.stale === true ? 0.55 : 1,
                }}
              >
                <IconCircle
                  icon={lamp.icon}
                  tone={isBlind(data) ? 'neutral' : TONES[lamp.lit]}
                  side={CIRCLE}
                />
                <Text
                  numberOfLines={1}
                  style={{ color: colors.foregroundMuted, fontSize: typography.size.sm }}
                >
                  {lamp.name}
                </Text>
              </Pressable>
            )
          })}
        </ScrollView>
      </View>
    </TileBox>
  )
}
