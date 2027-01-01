/** An energy system now: a circle for each part it has, with what goes through it. */
import type { ReactElement } from 'react'
import { Pressable, Text, type TextStyle, View } from 'react-native'
import type { GridSize } from '../../dashboards/model/layout'
import { IconCircle } from './IconCircle'
import { useTileLook } from './look'
import { openerActions } from './parts'
import { isBlind, labelOf } from './rules'
import { TileBox } from './TileBox'
import type { TileActions, TileState, TileTone } from './types'

const CIRCLE = 44
/** A number cut short says something else: it grows only as far as it still fits. */
const NODE_TEXT_SCALE = 1.2

export interface EnergyPart {
  readonly id: string
  readonly icon: string
  readonly tone: TileTone
  /** Already written, with its unit; a dash for what the system does not know. */
  readonly value: string
  /** What the part is, or which way it goes while something goes through it. */
  readonly label: string
  /** Read aloud: the part by its name, whatever the label says. */
  readonly spoken: string
}

export interface EnergyTileData extends TileState {
  readonly size: GridSize
  readonly title: string
  /** Beside the title: what the day gave. */
  readonly aside?: string
  readonly parts: readonly EnergyPart[]
  /** In the place of the parts: what is not known, or why none is drawn. */
  readonly note?: string
}

interface EnergyTileProps extends Pick<TileActions, 'onPress' | 'onLongPress' | 'openLabel'> {
  readonly data: EnergyTileData
}

function Part({ part }: { readonly part: EnergyPart }): ReactElement {
  const { colors, typography, spacing } = useTileLook()
  return (
    <View testID="energy-part" style={{ flex: 1, minWidth: 0, alignItems: 'center' }}>
      <IconCircle icon={part.icon} tone={part.tone} side={CIRCLE} />
      <Text
        numberOfLines={1}
        maxFontSizeMultiplier={NODE_TEXT_SCALE}
        style={{
          marginTop: spacing.sm,
          color: colors.foreground,
          fontSize: typography.size.sm,
          fontWeight: typography.weight.bold,
        }}
      >
        {part.value}
      </Text>
      <Text
        numberOfLines={1}
        maxFontSizeMultiplier={NODE_TEXT_SCALE}
        style={{ color: colors.foregroundMuted, fontSize: typography.size.xs }}
      >
        {part.label}
      </Text>
    </View>
  )
}

export function EnergyTile({
  data,
  onPress,
  onLongPress,
  openLabel,
}: EnergyTileProps): ReactElement {
  const { colors, spacing, typography } = useTileLook()
  const parts = isBlind(data) ? [] : data.parts
  const quiet: TextStyle = {
    color: colors.foregroundMuted,
    fontSize: typography.size.md,
    fontWeight: typography.weight.medium,
  }
  return (
    <TileBox size={data.size}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={labelOf(
          data.title,
          data.aside,
          ...parts.map((part) => `${part.spoken} ${part.value}`),
          data.note,
          data.statusWord,
        )}
        accessibilityState={{ disabled: !onPress && !onLongPress }}
        onPress={onPress}
        onLongPress={onLongPress}
        {...openerActions(onLongPress, openLabel)}
        style={{
          flex: 1,
          paddingHorizontal: spacing.lg,
          paddingTop: spacing.lg,
          paddingBottom: spacing.md,
          opacity: data.stale === true ? 0.55 : 1,
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
          <Text numberOfLines={1} style={{ ...quiet, flex: 1, minWidth: 0 }}>
            {data.title}
          </Text>
          {data.aside === undefined ? null : (
            <Text numberOfLines={1} style={{ ...quiet, flexShrink: 0 }}>
              {data.aside}
            </Text>
          )}
        </View>
        {parts.length === 0 ? (
          <View style={{ flex: 1, justifyContent: 'center' }}>
            <Text
              numberOfLines={2}
              style={{ color: colors.foregroundMuted, fontSize: typography.size.lg }}
            >
              {data.note ?? ''}
            </Text>
          </View>
        ) : (
          <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.xs }}>
            {parts.map((part) => (
              <Part key={part.id} part={part} />
            ))}
          </View>
        )}
      </Pressable>
    </TileBox>
  )
}
