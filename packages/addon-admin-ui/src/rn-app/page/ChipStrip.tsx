/**
 * The quick chips of a page: one line that scrolls sideways, in the order they were stored. A name
 * shortens, a value never does. Nothing is drawn, and no room taken, without chips.
 */
import { Icon } from '@dominevo/viewer-kit'
import type { ReactElement } from 'react'
import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native'
import type { TileAsk } from '../../dashboards/model/tile-ask'
import type { Chip, ChipData, ChipRead } from '../map/chips'
import { type TileLook, toneLook, useTileLook } from '../tiles/look'
import { openerActions } from '../tiles/parts'
import { useWords } from '../words'

/** The place a finger has, and the pill drawn in the middle of it. */
const HEIGHT = 44
const PILL_HEIGHT = 38
const MAX_WIDTH = 244
const GLYPH = 18
const MARK = 16
const MARK_RULE = 20
/** The line keeps its height at any text size: the words grow as far as they still stand in it. */
const TEXT_SCALE = 1.3

interface ChipLook {
  readonly fill: string
  /** Every word and mark of a chip that is filled; a quiet chip has its own colour for each. */
  readonly ink: string | undefined
  readonly glyph: string
}

/**
 * A chip that asks to be seen is filled whole, and everything on it is one colour. The light theme's
 * warning fill is a brown under white, so there the amber itself carries the dark words.
 */
function chipLook(theme: TileLook, data: ChipData): ChipLook {
  const { colors, mode, tileColor } = theme
  if (data.alert === 'danger') {
    return { fill: colors.dangerFill, ink: colors.dangerOn, glyph: colors.dangerOn }
  }
  if (data.alert === 'warning') {
    const [fill, ink] =
      mode === 'light'
        ? [colors.warning, colors.foreground]
        : [colors.warningFill, colors.warningOn]
    return { fill, ink, glyph: ink }
  }
  const tone = data.tone
  const glyph =
    tone === 'neutral'
      ? colors.foregroundMuted
      : tone === 'accent' || tone === 'accentDim'
        ? colors.primary
        : toneLook(colors, tone).ink
  return { fill: tileColor, ink: undefined, glyph }
}

interface ChipActions {
  readonly onRun: (deviceId: number, ask: TileAsk) => void
  readonly onOpen: (deviceId: number) => void
  readonly onList: (title: string, deviceIds: readonly number[]) => void
}

function ChipView({ chip, onRun, onOpen, onList }: ChipActions & { chip: Chip }): ReactElement {
  const { data, press } = chip
  const theme = useTileLook()
  const { colors, spacing, typography } = theme
  const text = useWords()
  const open = (): void => {
    if (press.kind === 'list') return onList(press.title, press.deviceIds)
    onOpen(press.deviceId)
  }
  const run = (): void => {
    if (press.kind === 'run') return onRun(press.deviceId, press.ask)
    open()
  }
  const look = chipLook(theme, data)
  const words = { fontSize: typography.size.md }
  return (
    <Pressable
      testID={`chip-${data.id}`}
      accessibilityRole="button"
      accessibilityLabel={data.spoken}
      onPress={run}
      onLongPress={open}
      {...openerActions(open, text('dashboardsApp.sheet.open'))}
      style={{ height: HEIGHT, justifyContent: 'center', opacity: data.stale === true ? 0.55 : 1 }}
    >
      <View
        testID="chip-pill"
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: spacing.md,
          height: PILL_HEIGHT,
          maxWidth: MAX_WIDTH,
          paddingHorizontal: spacing.lg,
          borderRadius: PILL_HEIGHT / 2,
          ...(data.outline === true
            ? { borderWidth: 1, borderColor: colors.border }
            : { backgroundColor: look.fill }),
        }}
      >
        <View testID={data.alert === undefined ? undefined : `chip-solid-${data.alert}`}>
          {data.busy === true ? (
            <ActivityIndicator color={look.glyph} />
          ) : (
            <Icon name={data.icon} size={GLYPH} color={look.glyph} />
          )}
        </View>
        {data.name === null ? null : (
          <Text
            testID="chip-name"
            numberOfLines={1}
            maxFontSizeMultiplier={TEXT_SCALE}
            style={{
              ...words,
              color: look.ink ?? colors.foregroundMuted,
              flexShrink: 1,
              minWidth: 0,
            }}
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
              color: look.ink ?? colors.foreground,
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
            style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}
          >
            <View
              style={{ width: 1, height: MARK_RULE, backgroundColor: look.ink ?? colors.border }}
            />
            <Icon name={data.mark} size={MARK} color={look.ink ?? colors.foregroundMuted} />
          </View>
        )}
      </View>
    </Pressable>
  )
}

interface ChipStripProps extends ChipActions {
  readonly chips: readonly ChipRead[]
  /** Nothing is drawn above the line: it takes up the page's own top padding. */
  readonly atTop: boolean
}

export function ChipStrip({ chips, atTop, ...actions }: ChipStripProps): ReactElement | null {
  const { spacing } = useTileLook()
  const drawn = chips.flatMap((chip) => (chip === null || chip === 'wait' ? [] : [chip]))
  // While they are read the line is kept, so that the page does not move under a finger.
  if (drawn.length === 0 && !chips.includes('wait')) return null
  return (
    // Edge to edge: the line scrolls past the sides of the page.
    <View
      testID="chip-line"
      style={{
        height: HEIGHT,
        marginHorizontal: -spacing.lg,
        marginTop: atTop ? -spacing.lg : 0,
        marginBottom: spacing.lg,
      }}
    >
      {/* scroll-inset-ok: a horizontal strip */}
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
