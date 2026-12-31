/**
 * The quick chips of a page: one line that scrolls sideways, in the order they were stored. A name
 * shortens, a value never does. Nothing is drawn, and no room taken, without chips.
 */
import { Icon } from '@dominevo/viewer-kit'
import type { ReactElement } from 'react'
import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native'
import type { TileAsk } from '../../dashboards/model/tile-ask'
import type { Chip, ChipRead } from '../map/chips'
import { toneLook, useTileLook } from '../tiles/look'
import { openerActions } from '../tiles/parts'
import { useWords } from '../words'

const HEIGHT = 44
const MAX_WIDTH = 244
const ICON_TILE = 32
const GLYPH = 18
const MARK = 18
/** The line keeps its height at any text size: the words grow as far as they still stand in it. */
const TEXT_SCALE = 1.3
/** A tint under the words, soft enough for them in both themes. */
const WASH = 0.24

interface ChipActions {
  readonly onRun: (deviceId: number, ask: TileAsk) => void
  readonly onOpen: (deviceId: number) => void
  readonly onList: (title: string, deviceIds: readonly number[]) => void
}

function ChipView({ chip, onRun, onOpen, onList }: ChipActions & { chip: Chip }): ReactElement {
  const { data, press } = chip
  const { colors, spacing, radius, typography, tileColor } = useTileLook()
  const text = useWords()
  const open = (): void => {
    if (press.kind === 'list') return onList(press.title, press.deviceIds)
    onOpen(press.deviceId)
  }
  const run = (): void => {
    if (press.kind === 'run') return onRun(press.deviceId, press.ask)
    open()
  }
  const look = toneLook(colors, data.tone)
  const words = { fontSize: typography.size.md }
  return (
    <Pressable
      testID={`chip-${data.id}`}
      accessibilityRole="button"
      accessibilityLabel={data.spoken}
      onPress={run}
      onLongPress={open}
      {...openerActions(open, text('dashboardsApp.sheet.open'))}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: spacing.md,
        height: HEIGHT,
        maxWidth: MAX_WIDTH,
        paddingLeft: (HEIGHT - ICON_TILE) / 2,
        paddingRight: spacing.lg,
        borderRadius: radius.xl,
        overflow: 'hidden',
        opacity: data.stale === true ? 0.55 : 1,
        ...(data.outline === true
          ? { borderWidth: 1, borderColor: colors.border }
          : { backgroundColor: tileColor }),
      }}
    >
      {data.wash === undefined ? null : (
        <View
          testID={`chip-wash-${data.wash}`}
          style={{
            position: 'absolute',
            top: 0,
            right: 0,
            bottom: 0,
            left: 0,
            backgroundColor: colors[data.wash],
            opacity: WASH,
          }}
        />
      )}
      <View
        style={{
          width: ICON_TILE,
          height: ICON_TILE,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <View
          style={{
            position: 'absolute',
            width: ICON_TILE,
            height: ICON_TILE,
            borderRadius: radius.lg,
            backgroundColor: look.fill,
            opacity: look.strength,
          }}
        />
        {/* In its own view: on the web a bare drawing is painted under the fill beside it. */}
        <View>
          {data.busy === true ? (
            <ActivityIndicator color={look.ink} />
          ) : (
            <Icon name={data.icon} size={GLYPH} color={look.ink} />
          )}
        </View>
      </View>
      {data.name === null ? null : (
        <Text
          testID="chip-name"
          numberOfLines={1}
          maxFontSizeMultiplier={TEXT_SCALE}
          style={{ ...words, color: colors.foregroundMuted, flexShrink: 1, minWidth: 0 }}
        >
          {data.name}
        </Text>
      )}
      {data.value === '' ? null : (
        <Text
          testID="chip-value"
          numberOfLines={1}
          maxFontSizeMultiplier={TEXT_SCALE}
          style={{
            ...words,
            color: colors.foreground,
            fontWeight: typography.weight.bold,
            flexShrink: 0,
          }}
        >
          {data.value}
        </Text>
      )}
      {data.mark === undefined ? null : (
        <View
          testID="chip-mark"
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.md,
          }}
        >
          <View
            style={{ width: 1, height: ICON_TILE - spacing.sm, backgroundColor: colors.border }}
          />
          <Icon name={data.mark} size={MARK} color={colors.foregroundMuted} />
        </View>
      )}
    </Pressable>
  )
}

interface ChipStripProps extends ChipActions {
  readonly chips: readonly ChipRead[]
}

export function ChipStrip({ chips, ...actions }: ChipStripProps): ReactElement | null {
  const { spacing } = useTileLook()
  const drawn = chips.flatMap((chip) => (chip === null || chip === 'wait' ? [] : [chip]))
  // While they are read the line is kept, so that the page does not move under a finger.
  if (drawn.length === 0 && !chips.includes('wait')) return null
  return (
    // Edge to edge: the line scrolls past the sides of the page.
    <View style={{ height: HEIGHT, marginHorizontal: -spacing.lg, marginBottom: spacing.lg }}>
      <ScrollView
        testID="chip-strip"
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ paddingHorizontal: spacing.lg, gap: spacing.md }}
      >
        {drawn.map((chip) => (
          <ChipView key={chip.data.id} chip={chip} {...actions} />
        ))}
      </ScrollView>
    </View>
  )
}
