/**
 * What an administrator sees of the house (planning#1667): the summary of the system, the nodes of
 * the cluster, the recordings or the storage, as the home-screen widgets read them. Nothing scrolls
 * in it; a camera opens its device. Not read is a dash and "not read", never a zero. A person who is
 * no administrator reads that it is not for them, and nothing else.
 */
import { Button, cn, formatLocaleTime } from '@dominevo/ui-library'
import { Check } from 'lucide-react'
import { type ReactNode, useContext, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { demoSystem, useDemo } from '../data/demo'
import { useSystem } from '../data/use-system'
import {
  type SystemBar,
  type SystemBoard,
  type SystemCounter,
  type SystemRow,
  type SystemTone,
  systemBoard,
  systemFace,
  systemSourceOf,
  systemViewOf,
} from '../model/system'
import { WidgetTapsContext } from './Tap'
import { IconTile, TONE_FILL, useIcon } from './TileFrame'
import { useMinute } from './use-minute'
import type { SizedWidgetProps } from './widget-props'

const INK: Readonly<Record<SystemTone, string>> = {
  warning: 'text-warning',
  danger: 'text-danger',
  success: 'text-success',
  info: 'text-info',
  neutral: 'text-foreground-muted',
}
const FILL: Readonly<Record<SystemTone, string>> = {
  warning: TONE_FILL.warning,
  danger: TONE_FILL.danger,
  success: TONE_FILL.success,
  info: TONE_FILL.info,
  neutral: TONE_FILL.muted,
}
const BAR: Readonly<Record<SystemTone, string>> = {
  warning: 'bg-warning',
  danger: 'bg-danger',
  success: 'bg-success',
  info: 'bg-info',
  neutral: 'bg-foreground-muted',
}
const PRESS =
  'cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary'
const LINE = 'flex min-h-0 flex-1 items-center gap-2'

interface CircleProps {
  readonly icon: string
  readonly tone: SystemTone
  /** A smaller side, where three share a line. */
  readonly side?: string
}

function Circle({ icon, tone, side }: CircleProps): ReactNode {
  const drawn = useIcon(icon)
  // Nothing wrong is a check, whatever the view.
  return <IconTile icon={tone === 'success' ? Check : drawn} className={cn(FILL[tone], side)} />
}

function HeadIcon({ icon }: { readonly icon: string }): ReactNode {
  const Drawn = useIcon(icon)
  return <Drawn className="size-4 shrink-0" aria-hidden />
}

interface BarProps {
  readonly bar: SystemBar
  /** The track is drawn: else the figure alone. */
  readonly track: boolean
}

function Bar({ bar, track }: BarProps): ReactNode {
  return (
    <span className={cn('flex min-w-0 items-center gap-2', track && 'flex-1')}>
      {track &&
        (bar.percent === null ? (
          <span className="flex-1" />
        ) : (
          <span
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(bar.percent)}
            className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-hover"
          >
            <span
              className={cn('block h-full origin-left rounded-full', BAR[bar.tone])}
              // ui-check-ok: a measured width, not a colour or a spacing of the design
              style={{ width: `${Math.max(0, Math.min(100, bar.percent))}%` }}
            />
          </span>
        ))}
      {/* Without its track a figure takes only the room of "100%": the name beside it keeps the rest. */}
      <span
        className={cn(
          'shrink-0 text-right text-xs tabular-nums text-foreground-muted',
          track ? 'w-10' : 'w-9',
        )}
      >
        {bar.text}
      </span>
    </span>
  )
}

interface RowLineProps {
  readonly row: SystemRow
  readonly heads: readonly string[]
  readonly tracks: boolean
  readonly onDevice: ((deviceId: number) => void) | undefined
}

function RowLine({ row, heads, tracks, onDevice }: RowLineProps): ReactNode {
  const { deviceId } = row
  const label = [
    row.name,
    row.aside,
    ...row.bars.map((bar, i) => [heads[i], bar.text].filter(Boolean).join(' ')),
    row.value,
  ]
    .filter((one) => one !== null)
    .join(', ')
  const drawn = (
    <>
      <span className="flex min-w-0 flex-1 items-baseline gap-2">
        <span className="truncate font-semibold text-foreground">{row.name}</span>
        {row.aside !== null && (
          <span className={cn('shrink-0 text-xs', INK[row.tone])}>{row.aside}</span>
        )}
      </span>
      {row.bars.length > 0 && (
        <span className={cn('flex items-center', tracks ? 'flex-[2] gap-3' : 'gap-2')}>
          {row.bars.map((bar, i) => (
            <Bar key={heads[i] ?? i} bar={bar} track={tracks} />
          ))}
        </span>
      )}
      {row.value !== null && (
        <span
          className={cn(
            'shrink-0 font-semibold tabular-nums',
            row.tone === 'neutral' ? 'text-foreground' : INK[row.tone],
          )}
        >
          {row.value}
        </span>
      )}
    </>
  )
  if (deviceId === null || onDevice === undefined) {
    return (
      <div
        role="group"
        aria-label={label}
        className={cn(LINE, tracks ? 'gap-3' : 'gap-2', 'text-sm')}
      >
        {drawn}
      </div>
    )
  }
  return (
    <Button
      type="button"
      variant="unstyled"
      onClick={() => onDevice(deviceId)}
      aria-label={label}
      className={cn(LINE, tracks ? 'gap-3' : 'gap-2', 'text-left text-sm', PRESS)}
    >
      {drawn}
    </Button>
  )
}

interface CounterProps {
  readonly counter: SystemCounter
  /** Its name is drawn under the count: else the icon says it. */
  readonly named: boolean
}

function Counter({ counter, named }: CounterProps): ReactNode {
  return (
    <div
      role="group"
      aria-label={`${counter.label}, ${counter.count}`}
      data-named={named}
      // Without its name a count sits UNDER its icon: beside it a third of a narrow tile has no
      // room for "41%", and the next icon covered it.
      className={cn('flex min-w-0 flex-1 items-center', named ? 'gap-2' : 'flex-col gap-0.5')}
    >
      <Circle icon={counter.icon} tone={counter.tone} side={named ? 'size-8' : 'size-7'} />
      <span className="min-w-0">
        <span
          className={cn(
            'block whitespace-nowrap text-base font-semibold tabular-nums',
            !named && 'text-center',
            INK[counter.tone],
          )}
        >
          {counter.count}
        </span>
        {named && (
          <span className="line-clamp-2 text-xs leading-tight text-foreground-muted">
            {counter.label}
          </span>
        )}
      </span>
    </div>
  )
}

const linesOf = <T,>(all: readonly T[], columns: number): readonly T[][] =>
  all.reduce<T[][]>((lines, one, i) => {
    if (i % columns === 0) lines.push([one])
    else lines[lines.length - 1]?.push(one)
    return lines
  }, [])

interface BoardProps {
  readonly board: SystemBoard
  readonly wide: boolean
  readonly onRetry: (() => void) | undefined
  readonly onDevice: ((deviceId: number) => void) | undefined
}

function Board({ board, wide, onRetry, onDevice }: BoardProps): ReactNode {
  const { t } = useTranslation()
  // A track where the tile is wide: else the figure alone, so that no name is cut for it.
  const tracks = wide
  const head = (
    <>
      <HeadIcon icon={board.icon} />
      <span className="min-w-0 flex-1 truncate text-left font-medium">{board.title}</span>
      <span className={cn('text-base font-semibold tabular-nums', INK[board.tone])}>
        {board.count}
      </span>
    </>
  )
  return (
    <div className={cn('flex h-full flex-col bg-surface py-2', wide ? 'px-4' : 'px-3')}>
      {onRetry === undefined ? (
        <div className={cn(LINE, 'text-sm text-foreground-muted')}>{head}</div>
      ) : (
        <Button
          type="button"
          variant="unstyled"
          onClick={onRetry}
          aria-label={`${board.title}, ${board.count}, ${t('dashboards.retry')}`}
          className={cn(LINE, 'text-sm text-foreground-muted', PRESS)}
        >
          {head}
        </Button>
      )}
      {board.message !== null && (
        <p className="flex min-h-0 flex-[4] items-center justify-center text-center text-sm font-medium text-foreground-muted">
          {board.message}
        </p>
      )}
      {linesOf(board.counters, 3).map((counters) => (
        <div key={counters[0]?.key} className="flex min-h-0 flex-[2.5] items-center gap-2">
          {counters.map((counter) => (
            <Counter key={counter.key} counter={counter} named={wide} />
          ))}
        </div>
      ))}
      {board.heads.length > 0 && board.message === null && (
        <div className={cn(LINE, 'items-end gap-3 text-[0.6875rem] text-foreground-muted')}>
          <span className="flex-1" />
          <span className={cn('flex', tracks ? 'flex-[2] gap-3' : 'gap-2')}>
            {board.heads.map((one) => (
              <span key={one} className={tracks ? 'flex-1' : 'w-9 text-right'}>
                {one}
              </span>
            ))}
          </span>
        </div>
      )}
      {board.rows.map((row) => (
        <RowLine key={row.key} row={row} heads={board.heads} tracks={tracks} onDevice={onDevice} />
      ))}
      {board.note !== null && (
        <p className={cn(LINE, 'truncate text-xs text-foreground-muted')}>{board.note}</p>
      )}
      {board.foot !== null && (
        <div className={cn(LINE, 'gap-3 text-xs text-foreground-muted')}>
          {/* A narrow tile has no room for a bar beside the words: the figure says it. */}
          <span className={wide ? 'shrink-0' : 'min-w-0 flex-1 truncate'}>{board.foot.text}</span>
          {board.foot.bar !== null && <Bar bar={board.foot.bar} track={wide} />}
        </div>
      )}
    </div>
  )
}

export function SystemWidget({ widget, size }: SizedWidgetProps): ReactNode {
  const { t, i18n } = useTranslation()
  const taps = useContext(WidgetTapsContext)
  const now = useMinute()
  const view = systemViewOf(widget.config['view'])
  const demo = useDemo()
  const { read: told, retry } = useSystem(view, !demo)
  const face = useMemo(() => {
    const context = {
      say: t,
      now,
      // The page's language with the region of the person's browser: their own clock.
      clock: (at: number) => formatLocaleTime(at, { hour: '2-digit', minute: '2-digit' }),
      language: i18n.language,
    }
    const read = demo
      ? { status: 'ok' as const, told: demoSystem(systemSourceOf(view), t, now) }
      : told
    return systemFace(systemBoard(read, view, context), size, t)
  }, [demo, told, view, t, now, i18n.language, size])
  // Nothing is pressed in the editor, where a widget is a picture of itself.
  const onRetry = taps === null ? undefined : retry
  if (face.form === 'words') {
    return (
      <p
        className={cn(
          'flex h-full items-center justify-center bg-surface p-2 text-center text-foreground-muted',
          size.w < 2 ? 'text-[0.6875rem]' : 'text-xs',
        )}
      >
        {face.text}
      </p>
    )
  }
  if (face.form === 'board') {
    return (
      <Board
        board={face.board}
        wide={face.wide}
        onRetry={onRetry}
        onDevice={taps === null ? undefined : taps.openDevice}
      />
    )
  }
  const stacked = face.form === 'badge'
  const drawn = (
    <>
      <Circle icon={face.icon} tone={face.tone} />
      <span className={cn('min-w-0', !stacked && 'flex-1 text-left')}>
        <span className="block truncate text-sm font-semibold text-foreground">{face.name}</span>
        <span
          className={cn(
            'block truncate text-xs',
            stacked ? INK[face.tone] : 'text-foreground-muted',
          )}
        >
          {face.line}
        </span>
      </span>
    </>
  )
  const box = cn(
    'flex h-full w-full items-center gap-2.5 bg-surface p-3',
    stacked && 'flex-col justify-center gap-1 text-center',
  )
  return onRetry === undefined ? (
    <div className={box}>{drawn}</div>
  ) : (
    <Button
      type="button"
      variant="unstyled"
      onClick={onRetry}
      aria-label={`${face.name}, ${face.line}, ${t('dashboards.retry')}`}
      className={cn(box, PRESS)}
    >
      {drawn}
    </Button>
  )
}
