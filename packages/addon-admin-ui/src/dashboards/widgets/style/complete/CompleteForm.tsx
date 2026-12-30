/**
 * The "Complete" style: everything there is of a device on one surface (planning#1695). Its header,
 * then its controls one under the other, each under its name, and the last 24 hours, which take the
 * height that is left. A larger widget shows more of them.
 */
import type { DeviceDetail, DeviceTile } from '@dominevo/types'
import type { DashboardWidgetLook } from '@dominevo/types/client'
import { parseCapKey, Skeleton, Switch } from '@dominevo/ui-library'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useAuth } from '../../../../contexts/auth-context'
import { usePageTilesContext } from '../../../data/page-tiles'
import { useSeriesList } from '../../../data/use-series'
import { useDeviceDetail } from '../../../detail/use-device-detail'
import { rowsPx } from '../../../grid/geometry'
import { drawnDevice } from '../../../model/containers'
import type { DrawnSeries } from '../../../model/history-series'
import type { GridSize } from '../../../model/layout'
import { withUnit } from '../../../model/tenths'
import { chartedReadingOf } from '../../../model/tile-reading'
import { askAction } from '../../large/Pad'
import { isLit, TileIcon } from '../../TileIcon'
import { NotReadLink } from '../../TileLink'
import { useElementSize } from '../../use-element-size'
import { type CommandEffects, type TileCommands, useCommands } from '../../use-tile-commands'
import { fieldWord } from '../../vocab-words'
import { Header } from '../parts'
import { simpleTextsOf } from '../simple-texts'
import { COLUMN_GAP_PX, type Column, fitParts, mostPx, partPx, type Room } from './complete-fit'
import { type HistoryPart, type Power, partKey, partsOf, powerOf } from './complete-parts'
import { DayHistory } from './DayHistory'
import { historiesOf } from './history-parts'
import { OnePart, type PartProps } from './parts'
import { useLightColour } from './use-light-colour'

/** From here the history stands beside the controls. */
const WIDE = 6
/** The padding of the widget and its header, over the room of the parts. */
const AROUND_PX = 24
const HEADER_PX = 48
/** Of four cells on the narrowest phone. */
const NARROWEST_PX = 300

export interface CompleteFormProps {
  readonly deviceId: number
  readonly tile: DeviceTile
  readonly title: string | undefined
  readonly look: DashboardWidgetLook | undefined
  readonly size: GridSize
}

/** What a device that is away said last, in one number or one word. */
function lastOf({ tile, rows, facts }: DeviceDetail, language: string): string | null {
  const slider = rows
    .flatMap(({ controls }) => controls)
    .find((one) => one.kind === 'slider' && one.value !== null)
  if (tile.value) return tile.value.text
  if (slider?.kind === 'slider') return withUnit(slider.value, slider.unit, language)
  const status = rows.find((row) => row.status !== null)?.status
  return (status ?? facts.find(({ id }) => id !== 'battery')?.text)?.text ?? null
}

function useLine(detail: DeviceDetail): string {
  const { t, i18n } = useTranslation()
  const { tile, facts, rows } = detail
  if (tile.state === 'offline') {
    const last = lastOf(detail, i18n.language)
    return last === null
      ? t('dashboards.tile.offline')
      : t('dashboards.complete.away', { value: last })
  }
  if (tile.state === 'unknown') return t('dashboards.tile.unknown')
  // The hub says of a sensor of two states only that it is on or off; its row has the word.
  const word = tile.kind === 'sensor-binary' ? rows.find(({ status }) => status)?.status : null
  if (word) return word.text
  const { line } = simpleTextsOf(tile, {
    language: i18n.language,
    now: (value) => value,
    playing: t('dashboards.style.playing'),
    playingCell: t('dashboards.style.playingCell'),
    online: t('dashboards.style.online'),
  })
  // How bright or how fast, where the state is only that it is on.
  const level = facts.find(({ id }) => id === 'level' || id === 'speed')?.text.text
  return level === undefined || !isLit(tile) || line.includes(level) ? line : `${line} · ${level}`
}

interface PowerSwitchProps {
  readonly power: Power
  readonly tile: DeviceTile
  readonly commands: TileCommands
}

function PowerSwitch({ power, tile, commands }: PowerSwitchProps): ReactNode {
  const { t } = useTranslation()
  const press = (): void => {
    if (power.from === 'tile') return askAction(commands, tile, power.part)
    const { id, label } = power.control
    void commands.ask({
      command: { via: 'control', control: id },
      label: label.text,
      value: power.on ? 'off' : 'on',
    })
  }
  return (
    <Switch
      checked={power.on}
      aria-label={t('dashboards.complete.power')}
      disabled={commands.blocked}
      // The room a finger needs is no taller than the header.
      className="-my-1 min-h-11 min-w-11 shrink-0 justify-end disabled:opacity-50"
      // save-discard: a live device control, it acts at once
      onCheckedChange={press}
    />
  )
}

interface Histories {
  /** None only when the hub answered that it keeps none. */
  readonly parts: readonly HistoryPart[]
  readonly retry: () => void
}

function useHistories(detail: DeviceDetail, deviceId: number): Histories {
  const { i18n } = useTranslation()
  const callerId = useAuth().user?.id ?? ''
  const { tile } = detail
  const list = useSeriesList(callerId, drawnDevice(tile, deviceId))
  const retry = (): void => void list.refetch()
  // What was read before stays when a later read fails.
  if (!list.data) return { parts: [list.isError ? 'failed' : 'pending'], retry }
  const shown = chartedReadingOf(tile, i18n.language).shown?.key ?? null
  return { parts: historiesOf(tile, list.data, shown), retry }
}

const isDrawnSeries = (series: HistoryPart): series is DrawnSeries =>
  typeof series !== 'string' && series.kind !== 'counter'

function useHistoryLabel(): (series: HistoryPart) => string {
  const { t, i18n } = useTranslation()
  return (series) => {
    const day = t('dashboards.detail.history')
    if (!isDrawnSeries(series) || series.kind !== 'gauge') return day
    const key = parseCapKey(series.key)
    const word = (key && fieldWord(key.cap, key.field, i18n.language)) ?? series.displayName
    return t('dashboards.complete.historyOf', { word })
  }
}

interface ColumnProps extends PartProps {
  readonly column: Column
  readonly isAlone: boolean
  readonly onReadHistory: () => void
}

function PartColumn({ column, isAlone, onReadHistory, ...props }: ColumnProps): ReactNode {
  const labelOf = useHistoryLabel()
  const isOnlyRead =
    isAlone && column.parts.every(({ type }) => type === 'history' || type === 'facts')
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3">
      {column.parts.map((part) => {
        const least = partPx(part, props.width)
        const room = {
          // Charts are of one height, unless the first alone has room only for less.
          flexBasis:
            part.type === 'history' ? partPx({ ...part, main: false }, props.width) : least,
          minHeight: least,
          maxHeight: mostPx(part, column, props.width) ?? undefined,
        }
        return (
          <div
            key={partKey(part)}
            data-part={partKey(part)}
            className="shrink grow"
            style={room} // ui-check-ok: heights computed from the room of the widget
          >
            {part.type === 'history' ? (
              <div className="flex h-full flex-col gap-1.5">
                <p className="truncate text-xs leading-4 text-foreground-muted">
                  {labelOf(part.series)}
                </p>
                <div className="min-h-0 flex-1">
                  {isDrawnSeries(part.series) ? (
                    <DayHistory
                      deviceId={drawnDevice(props.tile, props.deviceId)}
                      series={part.series}
                      totals={isOnlyRead}
                      label={`${props.name}, ${labelOf(part.series)}`}
                    />
                  ) : part.series === 'failed' ? (
                    <p className="text-xs text-foreground-muted">
                      <NotReadLink onPress={onReadHistory} />
                    </p>
                  ) : (
                    <Skeleton className="h-full w-full" />
                  )}
                </div>
              </div>
            ) : (
              <OnePart part={part} {...props} />
            )}
          </div>
        )
      })}
    </div>
  )
}

interface KnownProps extends CompleteFormProps {
  readonly detail: DeviceDetail
  readonly effects: CommandEffects
  /** What was not read of it, in the place of its state. */
  readonly onRetry?: () => void
}

function Known(props: KnownProps): ReactNode {
  const { deviceId, detail, effects, title, look, size, onRetry } = props
  const { tile } = detail
  const line = useLine(detail)
  const ran = useCommands(tile, effects)
  const light = useLightColour(detail, deviceId, effects)
  const histories = useHistories(detail, deviceId)
  const { ref, size: measured } = useElementSize<HTMLDivElement>()
  const away = tile.state === 'offline'
  // A device that cannot be reached takes no command; what it last said stays readable.
  const commands = away ? { ...ran, blocked: true, connected: false } : ran
  const power = powerOf(detail)
  const wide = size.w >= WIDE
  const room: Room = {
    width: measured?.width ?? (wide ? 2 * NARROWEST_PX : NARROWEST_PX),
    height: measured?.height ?? rowsPx(size.h) - AROUND_PX - HEADER_PX,
  }
  const parts = partsOf(detail, {
    colour: light.offer,
    histories: histories.parts,
    said: line,
  })
  const columns = fitParts(parts, room, wide)
  const icon = <TileIcon tile={tile} look={look} unknown={tile.state === 'unknown'} />
  const name = title ?? tile.name
  return (
    <section
      aria-label={name}
      data-look={away ? 'offline' : isLit(tile) ? 'lit' : 'plain'}
      className="flex h-full flex-col gap-3 bg-surface p-3"
    >
      <Header
        control={{
          icon,
          name,
          nameHidden: look?.title === 'hidden',
          line,
          problem: ran.problem ?? light.problem,
        }}
        trailing={power && <PowerSwitch power={power} tile={tile} commands={commands} />}
      />
      {onRetry && (
        <p className="text-xs text-foreground-muted">
          <NotReadLink onPress={onRetry} />
        </p>
      )}
      <div ref={ref} className="flex min-h-0 flex-1 gap-5.5">
        {columns.map((column, at) => (
          <PartColumn
            key={at}
            column={column}
            isAlone={columns.length === 1}
            onReadHistory={histories.retry}
            deviceId={deviceId}
            tile={tile}
            commands={commands}
            icon={icon}
            name={name}
            width={columns.length > 1 ? (room.width - COLUMN_GAP_PX) / 2 : room.width}
            light={light}
          />
        ))}
      </div>
    </section>
  )
}

export function CompleteForm(props: CompleteFormProps): ReactNode {
  const { deviceId, tile, title, look } = props
  const { t } = useTranslation()
  const { user } = useAuth()
  const page = usePageTilesContext()
  const read = useDeviceDetail(user?.id ?? '', deviceId)
  if (read.status === 'ok') {
    return <Known {...props} detail={read.detail} effects={read.effects} />
  }
  if (read.status === 'failed') {
    // What the page knows of it is enough for its state and its main commands.
    const { connected, settle, reload } = page
    const known: DeviceDetail = { tile, facts: [], badges: [], rows: [] }
    const effects = {
      deviceId,
      connected,
      settle,
      reload,
      replace: (next: DeviceTile) => page.replace(deviceId, next),
    }
    return <Known {...props} detail={known} effects={effects} onRetry={read.retry} />
  }
  const pending = read.status === 'pending'
  return (
    <section
      aria-label={title ?? tile.name}
      aria-busy={pending}
      className="flex h-full flex-col gap-3 bg-surface p-3"
    >
      <Header
        control={{
          icon: <TileIcon tile={tile} look={look} unknown={!pending} />,
          name: title ?? tile.name,
          nameHidden: look?.title === 'hidden',
          line: t(pending ? 'dashboards.detail.reading' : 'dashboards.tile.unavailable'),
          problem: null,
        }}
      />
      {pending && <Skeleton className="min-h-0 w-full flex-1 rounded-xl" />}
    </section>
  )
}
