/** A device as one tile: stacked where it is one cell, in a row where it is wider. */
import type { ReactElement, ReactNode } from 'react'
import { Pressable, Text, useWindowDimensions, View } from 'react-native'
import { IconCircle } from './IconCircle'
import { FitName, isOneWord } from './FitName'
import { useTileLook, warnLook } from './look'
import { nameLinesIn } from './name-lines'
import { CornerMark, hasTrail, openerActions, Trailing } from './parts'
import { CELL_TEXT_SCALE, ReadingLine, type TileSideReading } from './ReadingLine'
import { commandOf, labelOf, toneOf } from './rules'
import { TileBox } from './TileBox'
import type { TileActions, TileData } from './types'

const STACK_ICON = 34
const ROW_ICON = 40
const NAME_LINE = 14
/** A longer word does not fit the line of one cell, and would break in its middle. */
const CELL_WORD = 9

/** Two lines only where each word has room on one: else one line, cut at its end. */
function nameLines(name: string, fontScale: number): 1 | 2 {
  const words = name.split(/\s+/)
  const fits = words.every((word) => word.length <= CELL_WORD)
  return words.length > 1 && fits && fontScale <= 1 ? 2 : 1
}

export interface BaseTileData extends TileData {
  /** The whole tile takes the colour of its tone. */
  readonly solid?: boolean
  /** One cell: the state and a number beside it, instead of the line where both fit. */
  readonly reading?: TileSideReading
  readonly retryLabel?: string
}

interface BaseTileProps extends TileActions {
  readonly data: BaseTileData
  /** The press only opens: it commands nothing, so it stays where nothing may be commanded. */
  readonly opens?: boolean
  /** Keys of its own at the end of a row. */
  readonly trailing?: ReactNode
}

export function BaseTile({
  data,
  onPress,
  onLongPress,
  openLabel,
  onAsk,
  onRetry,
  opens,
  trailing,
}: BaseTileProps): ReactElement {
  const { colors, mode, spacing, typography } = useTileLook()
  const stacked = data.size.w === 1
  const { fontScale } = useWindowDimensions()
  const solid = data.solid === true && data.status === 'ok'
  const tone = toneOf(data, data.tone)
  const press = opens === true ? onPress : commandOf(data, onAsk, { kind: 'press' }, onPress)
  // Keys beside the row take their room from its own padding.
  const tight = trailing === undefined ? spacing.lg : spacing.md
  const warn = warnLook({ colors, mode })
  const ink = solid ? warn.ink : colors.foreground
  const quiet = solid ? warn.quiet : colors.foregroundMuted
  const marked = data.alarmed ? 'alarmed-words' : undefined
  const nameStyle = {
    color: data.alarmed ? colors.danger : ink,
    fontSize: stacked ? typography.size.sm : typography.size.lg,
    fontWeight: typography.weight.bold,
    ...(stacked && { lineHeight: NAME_LINE, textAlign: 'center' as const }),
  }
  const name =
    !stacked && isOneWord(data.name) ? (
      <FitName name={data.name} style={nameStyle} testID={marked} />
    ) : (
      <Text
        testID={marked}
        numberOfLines={
          stacked
            ? nameLines(data.name, fontScale)
            : nameLinesIn(data.size, fontScale, {
                name: typography.size.lg,
                under: typography.size.sm,
                gap: spacing.lg,
              })
        }
        maxFontSizeMultiplier={stacked ? CELL_TEXT_SCALE : undefined}
        style={nameStyle}
      >
        {data.name}
      </Text>
    )
  const reading = stacked ? data.reading : undefined
  // A device with nothing to say of its state has no line for it.
  const plain =
    data.line === '' ? null : (
      <Text
        testID={marked}
        numberOfLines={1}
        maxFontSizeMultiplier={stacked ? CELL_TEXT_SCALE : undefined}
        style={{
          color: data.alarmed ? colors.danger : quiet,
          fontSize: stacked ? typography.size.xs : typography.size.sm,
          ...(stacked && { textAlign: 'center' }),
        }}
      >
        {data.line}
      </Text>
    )
  const line = reading ? (
    <ReadingLine reading={reading} quiet={quiet} ink={ink}>
      {plain}
    </ReadingLine>
  ) : (
    plain
  )
  return (
    <TileBox size={data.size} wash={solid ? warn : undefined}>
      <View
        style={{
          flex: 1,
          flexDirection: 'row',
          alignItems: 'center',
          opacity: data.stale === true ? 0.55 : 1,
        }}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={labelOf(
            data.name,
            ...(reading ? [reading.state, reading.value] : [data.line]),
            data.statusWord,
          )}
          accessibilityState={{ disabled: !press && !onLongPress }}
          onPress={press}
          onLongPress={onLongPress}
          {...openerActions(onLongPress, openLabel)}
          style={{
            flex: 1,
            height: '100%',
            flexDirection: stacked ? 'column' : 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: stacked ? spacing.xs : tight,
            paddingHorizontal: stacked ? spacing.sm : tight,
          }}
        >
          <IconCircle
            icon={data.icon}
            tone={tone}
            side={stacked ? STACK_ICON : ROW_ICON}
            inverted={solid && warn.strength === 1}
          />
          {stacked ? (
            <View style={{ alignSelf: 'stretch' }}>
              {name}
              {line}
            </View>
          ) : (
            <View style={{ flex: 1, minWidth: 0 }}>
              {name}
              {line}
            </View>
          )}
        </Pressable>
        {stacked || !hasTrail(data) ? null : (
          <View style={{ paddingRight: tight }}>
            <Trailing state={data} retryLabel={data.retryLabel} onRetry={onRetry} onAsk={onAsk} />
          </View>
        )}
        {trailing}
      </View>
      {stacked ? <CornerMark state={data} /> : null}
    </TileBox>
  )
}
