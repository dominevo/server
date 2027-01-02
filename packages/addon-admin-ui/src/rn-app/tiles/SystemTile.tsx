/**
 * What an administrator sees of the house, at the size of its tile (planning#1667): a badge, a
 * pill, or a title over six counters or over rows with their bars. Nothing scrolls in it. What is
 * not for the person is words alone. Plain data only, as every tile.
 */
import { Icon } from '@dominevo/viewer-kit'
import type { ReactElement } from 'react'
import { Pressable, Text, View } from 'react-native'
import type { GridSize } from '../../dashboards/model/layout'
import type {
  SystemBar,
  SystemBoard,
  SystemCounter,
  SystemFace,
  SystemRow,
  SystemTone,
} from '../../dashboards/model/system'
import { BaseTile } from './BaseTile'
import { IconCircle } from './IconCircle'
import { type TileLook, useTileLook } from './look'
import { labelOf } from './rules'
import { TileBox } from './TileBox'

const HEAD_ICON = 16
const CIRCLE = 32
/** Three to a line in half the page. */
const TIGHT_CIRCLE = 24
const TRACK = 6
/** The room of "100%". */
const FIGURE = 40

interface SystemTileProps {
  readonly face: SystemFace
  readonly size: GridSize
  /** Reads again what was not read; absent where that would change nothing. */
  readonly onRetry: (() => void) | undefined
  readonly retryLabel: string
  readonly onDevice: (deviceId: number) => void
}

const ink = ({ colors }: TileLook, tone: SystemTone): string =>
  tone === 'neutral' ? colors.foregroundMuted : colors[tone]

interface BarProps {
  readonly bar: SystemBar
  /** The track is drawn: else the figure alone. */
  readonly track: boolean
}

function Bar({ bar, track }: BarProps): ReactElement {
  const look = useTileLook()
  const { colors, radius, spacing, typography } = look
  return (
    <View
      style={{
        ...(track && { flex: 1 }),
        minWidth: 0,
        flexDirection: 'row',
        alignItems: 'center',
        gap: spacing.md,
      }}
    >
      {track && bar.percent !== null ? (
        <View
          accessibilityRole="progressbar"
          accessibilityValue={{ min: 0, max: 100, now: Math.round(bar.percent) }}
          style={{
            flex: 1,
            height: TRACK,
            borderRadius: radius.pill,
            backgroundColor: colors.surfaceHover,
            overflow: 'hidden',
          }}
        >
          <View
            style={{
              width: `${Math.max(0, Math.min(100, bar.percent))}%`,
              height: TRACK,
              borderRadius: radius.pill,
              backgroundColor: ink(look, bar.tone),
            }}
          />
        </View>
      ) : track ? (
        <View style={{ flex: 1 }} />
      ) : null}
      <Text
        numberOfLines={1}
        style={{
          width: FIGURE,
          textAlign: 'right',
          color: colors.foregroundMuted,
          fontSize: typography.size.sm,
        }}
      >
        {bar.text}
      </Text>
    </View>
  )
}

interface RowProps {
  readonly row: SystemRow
  readonly heads: readonly string[]
  readonly tracks: boolean
  readonly onDevice: (deviceId: number) => void
}

function Row({ row, heads, tracks, onDevice }: RowProps): ReactElement {
  const look = useTileLook()
  const { colors, spacing, typography } = look
  const { deviceId } = row
  const label = labelOf(
    row.name,
    row.aside,
    ...row.bars.map((bar, i) => [heads[i], bar.text].filter(Boolean).join(' ')),
    row.value,
  )
  const line = { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.lg } as const
  const drawn = (
    <>
      <View
        style={{
          flex: 1,
          minWidth: 0,
          flexDirection: 'row',
          alignItems: 'baseline',
          gap: spacing.md,
        }}
      >
        <Text
          numberOfLines={1}
          style={{
            flexShrink: 1,
            color: colors.foreground,
            fontSize: typography.size.md,
            fontWeight: typography.weight.bold,
          }}
        >
          {row.name}
        </Text>
        {row.aside !== null ? (
          <Text
            numberOfLines={1}
            style={{ flexShrink: 0, color: ink(look, row.tone), fontSize: typography.size.sm }}
          >
            {row.aside}
          </Text>
        ) : null}
      </View>
      {row.bars.length > 0 ? (
        <View
          style={{
            ...(tracks && { flex: 2 }),
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.lg,
          }}
        >
          {row.bars.map((bar, i) => (
            <Bar key={heads[i] ?? i} bar={bar} track={tracks} />
          ))}
        </View>
      ) : null}
      {row.value !== null ? (
        <Text
          numberOfLines={1}
          style={{
            // The name gives way, never the value.
            flexShrink: 0,
            color: row.tone === 'neutral' ? colors.foreground : ink(look, row.tone),
            fontSize: typography.size.md,
            fontWeight: typography.weight.bold,
          }}
        >
          {row.value}
        </Text>
      ) : null}
    </>
  )
  return deviceId === null ? (
    <View accessible accessibilityLabel={label} style={line}>
      {drawn}
    </View>
  ) : (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={() => onDevice(deviceId)}
      style={line}
    >
      {drawn}
    </Pressable>
  )
}

interface CounterProps {
  readonly counter: SystemCounter
  /** Its name is drawn under the count: else the icon says it. */
  readonly named: boolean
}

function Counter({ counter, named }: CounterProps): ReactElement {
  const look = useTileLook()
  const { colors, spacing, typography } = look
  return (
    <View
      accessible
      accessibilityLabel={labelOf(counter.label, counter.count)}
      testID="system-counter"
      style={{
        flex: 1,
        minWidth: 0,
        alignItems: 'center',
        // Without its name a count sits UNDER its icon: beside it a third of a narrow tile has no
        // room for "41%", which broke into three lines.
        ...(named ? { flexDirection: 'row', gap: spacing.sm } : { gap: spacing.xs }),
      }}
    >
      <IconCircle icon={counter.icon} tone={counter.tone} side={named ? CIRCLE : TIGHT_CIRCLE} />
      <View style={named ? { flexShrink: 1, minWidth: 0 } : { alignItems: 'center' }}>
        <Text
          testID="system-count"
          numberOfLines={1}
          style={{
            color: ink(look, counter.tone),
            fontSize: typography.size.lg,
            fontWeight: typography.weight.bold,
          }}
        >
          {counter.count}
        </Text>
        {named ? (
          <Text
            numberOfLines={1}
            style={{ color: colors.foregroundMuted, fontSize: typography.size.sm }}
          >
            {counter.label}
          </Text>
        ) : null}
      </View>
    </View>
  )
}

/** `columns` to a line. */
const linesOf = <T,>(all: readonly T[], columns: number): readonly T[][] =>
  all.reduce<T[][]>((lines, one, i) => {
    if (i % columns === 0) lines.push([one])
    else lines[lines.length - 1]?.push(one)
    return lines
  }, [])

interface BoardProps extends Pick<SystemTileProps, 'onRetry' | 'retryLabel' | 'onDevice'> {
  readonly board: SystemBoard
  readonly wide: boolean
}

function Board({ board, wide, onRetry, retryLabel, onDevice }: BoardProps): ReactElement {
  const look = useTileLook()
  const { colors, spacing, typography } = look
  // A track where the tile is wide: else the figure alone, so that no name is cut for it.
  const tracks = wide
  const small = { color: colors.foregroundMuted, fontSize: typography.size.sm }
  const head = (
    <>
      <Icon name={board.icon} size={HEAD_ICON} color={colors.foregroundMuted} />
      <Text
        numberOfLines={1}
        style={{
          flex: 1,
          color: colors.foregroundMuted,
          fontSize: typography.size.md,
          fontWeight: typography.weight.medium,
        }}
      >
        {board.title}
      </Text>
      <Text
        style={{
          color: ink(look, board.tone),
          fontSize: typography.size.lg,
          fontWeight: typography.weight.bold,
        }}
      >
        {board.count}
      </Text>
    </>
  )
  const line = { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.md } as const
  return (
    <View style={{ flex: 1, paddingHorizontal: spacing.xl, paddingVertical: spacing.md }}>
      {onRetry === undefined ? (
        <View style={line}>{head}</View>
      ) : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={labelOf(board.title, board.count, retryLabel)}
          onPress={onRetry}
          style={line}
        >
          {head}
        </Pressable>
      )}
      {board.message !== null ? (
        <View style={{ flex: 4, alignItems: 'center', justifyContent: 'center' }}>
          <Text
            numberOfLines={2}
            style={{
              textAlign: 'center',
              color: colors.foregroundMuted,
              fontSize: typography.size.md,
              fontWeight: typography.weight.medium,
            }}
          >
            {board.message}
          </Text>
        </View>
      ) : null}
      {linesOf(board.counters, 3).map((counters) => (
        <View key={counters[0]?.key} style={{ ...line, flex: 2.5 }}>
          {counters.map((counter) => (
            <Counter key={counter.key} counter={counter} named={wide} />
          ))}
        </View>
      ))}
      {board.heads.length > 0 && board.message === null ? (
        <View style={{ ...line, gap: spacing.lg, alignItems: 'flex-end' }}>
          <View style={{ flex: 1 }} />
          <View style={{ ...(tracks && { flex: 2 }), flexDirection: 'row', gap: spacing.lg }}>
            {board.heads.map((one) => (
              <Text
                key={one}
                numberOfLines={1}
                style={{
                  ...small,
                  fontSize: typography.size.xs,
                  ...(tracks ? { flex: 1 } : { width: FIGURE, textAlign: 'right' }),
                }}
              >
                {one}
              </Text>
            ))}
          </View>
        </View>
      ) : null}
      {board.rows.map((row) => (
        <Row key={row.key} row={row} heads={board.heads} tracks={tracks} onDevice={onDevice} />
      ))}
      {board.note !== null ? (
        <View style={line}>
          <Text numberOfLines={1} style={small}>
            {board.note}
          </Text>
        </View>
      ) : null}
      {board.foot !== null ? (
        <View style={{ ...line, gap: spacing.lg }}>
          {/* A narrow tile has no room for a bar beside the words: the figure says it. */}
          <Text numberOfLines={1} style={{ ...small, ...(wide ? { flexShrink: 0 } : { flex: 1 }) }}>
            {board.foot.text}
          </Text>
          {board.foot.bar !== null ? <Bar bar={board.foot.bar} track={wide} /> : null}
        </View>
      ) : null}
    </View>
  )
}

export function SystemTile(props: SystemTileProps): ReactElement {
  const { face, size, onRetry, retryLabel, onDevice } = props
  const { colors, spacing, typography } = useTileLook()
  if (face.form === 'words') {
    return (
      <TileBox size={size}>
        <View
          style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.md }}
        >
          <Text
            numberOfLines={3}
            style={{
              textAlign: 'center',
              color: colors.foregroundMuted,
              fontSize: size.w < 2 ? typography.size.xs : typography.size.sm,
            }}
          >
            {face.text}
          </Text>
        </View>
      </TileBox>
    )
  }
  if (face.form === 'board') {
    return (
      <TileBox size={size}>
        <Board
          board={face.board}
          wide={face.wide}
          onRetry={onRetry}
          retryLabel={retryLabel}
          onDevice={onDevice}
        />
      </TileBox>
    )
  }
  const { name, line, icon, tone } = face
  return (
    <BaseTile
      // Nothing wrong is a check, whatever the view.
      data={{ size, name, line, icon: tone === 'success' ? 'check' : icon, tone, status: 'ok' }}
      opens
      onPress={onRetry}
    />
  )
}
