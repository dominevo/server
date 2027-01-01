/** A device as a tile. It draws what the hub says and never asks what type the device is. */
import type { DeviceTile } from '@dominevo/types'
import type { DashboardWidgetLook } from '@dominevo/types/client'
import { Skeleton } from '@dominevo/ui-library'
import { CircleSlash, CloudOff, type LucideIcon, RefreshCw } from 'lucide-react'
import { createContext, type ReactNode, useContext } from 'react'
import { useTranslation } from 'react-i18next'
import { type TileRead, usePageTilesContext, useTile } from '../data/page-tiles'
import { largeFormFor } from '../model/large-form'
import type { GridSize } from '../model/layout'
import { shownControls } from '../model/tile-controls'
import { CompactTile, type CompactTileProps } from './CompactTile'
import { LargeControls } from './large/LargeControls'
import { PlayerTile } from './large/PlayerTile'
import { TileControls } from './TileControls'
import { IconTile, TileFrame, type TileFrameProps, UNKNOWN_ICON } from './TileFrame'
import { isLit, TileIcon } from './TileIcon'
import { NotReadLink } from './TileLink'
import { useElementSize } from './use-element-size'
import { useTileCommands } from './use-tile-commands'

export { UNKNOWN_ICON } from './TileFrame'
export { NotReadLink, PictureOnly, TileLink } from './TileLink'

const PADDING_PX = 24

export interface MissingTileProps {
  readonly icon?: LucideIcon
  readonly name: string
  readonly line: ReactNode
  readonly look?: TileFrameProps['look']
}

/** Nothing to show in this cell: it keeps its place, so nothing else on the page moves. */
export function MissingTile(props: MissingTileProps): ReactNode {
  const { icon = CircleSlash, look = 'missing', name, line } = props
  return (
    <TileFrame
      look={look}
      icon={<IconTile icon={icon} className={UNKNOWN_ICON} />}
      name={name}
      line={line}
    />
  )
}

/** In the editor the actions of a selected widget take the place of its controls. */
export const ControlsHidden = createContext(false)

export interface TileCardProps {
  readonly deviceId: number
  readonly tile: DeviceTile
  /** The name the widget was given on the dashboard. */
  readonly title?: string | undefined
  readonly look?: DashboardWidgetLook | undefined
  /** What the line says instead of a state nobody knows, for what has no state (a scene). */
  readonly restingLine?: string | undefined
  /** In cells, for a widget that changes its form with its size. */
  readonly size?: GridSize
  /** In one cell: what its one line says. */
  readonly compact?: CompactTileProps['line'] | undefined
  /** In one cell: its state and a number beside it. */
  readonly reading?: CompactTileProps['reading']
}

/** "On · 60%": the state and the value, once each. */
function knownLine({ stateText, value }: DeviceTile): string {
  const texts = [stateText.text, value?.text ?? '']
  return [...new Set(texts.filter((text) => text !== '' && text !== '—'))].join(' · ')
}

export function TileCard(props: TileCardProps): ReactNode {
  const { deviceId, tile, title, look, restingLine, size: cells, compact, reading } = props
  const { t } = useTranslation()
  const commands = useTileCommands(deviceId, tile)
  const { ref, size } = useElementSize<HTMLDivElement>()
  const hidden = useContext(ControlsHidden)
  const name = title ?? tile.name
  if (tile.state === 'offline') {
    if (compact) {
      return (
        <CompactTile
          look="offline"
          icon={<IconTile icon={CloudOff} className={UNKNOWN_ICON} />}
          name={name}
          value={t('dashboards.tile.offline')}
          line={compact}
        />
      )
    }
    return (
      <MissingTile look="offline" icon={CloudOff} name={name} line={t('dashboards.tile.offline')} />
    )
  }
  const unknown = tile.state === 'unknown' && restingLine === undefined
  const lit = !unknown && isLit(tile)
  const line =
    tile.state === 'unknown'
      ? (restingLine ?? t('dashboards.tile.unknown'))
      : knownLine(tile) || (restingLine ?? '')
  const shown = shownControls(
    tile,
    size ? size.width - PADDING_PX : Number.POSITIVE_INFINITY,
    size?.height ?? 0,
  )
  const frame = unknown ? 'unknown' : lit ? 'lit' : 'plain'
  const iconTile = <TileIcon tile={tile} look={look} unknown={unknown} />
  if (compact) {
    // One thing in one line: the value says more than the word for the state beside it.
    const value = tile.value?.text ?? ''
    return (
      <CompactTile
        look={frame}
        icon={iconTile}
        name={name}
        value={unknown || value === '' || value === '—' ? line : value}
        line={compact}
        reading={reading}
      />
    )
  }
  const said =
    commands.problem === null ? (
      line
    ) : (
      <span role="status" className="text-danger">
        {commands.problem}
      </span>
    )
  const form = cells ? largeFormFor(tile, cells) : null
  if (form === 'player') {
    return (
      <PlayerTile
        tile={tile}
        deviceId={deviceId}
        commands={commands}
        icon={iconTile}
        name={name}
        nameHidden={look?.title === 'hidden'}
        line={said}
        problem={commands.problem !== null}
        controlsHidden={hidden}
      />
    )
  }
  return (
    <TileFrame
      ref={ref}
      look={frame}
      icon={iconTile}
      name={name}
      nameHidden={look?.title === 'hidden'}
      line={said}
    >
      {hidden ? null : form !== null && cells ? (
        <LargeControls
          form={form}
          size={cells}
          tile={tile}
          deviceId={deviceId}
          commands={commands}
        />
      ) : (
        <TileControls tile={tile} commands={commands} shown={shown} />
      )}
    </TileFrame>
  )
}

export interface TileOfDeviceProps {
  readonly deviceId: number | undefined
  readonly title?: string | undefined
  readonly compact?: CompactTileProps['line'] | undefined
  readonly children: (tile: DeviceTile, deviceId: number) => ReactNode
}

export interface WaitingProps {
  /** What is waited for, for a screen reader. */
  readonly label?: string
}

export function Waiting({ label }: WaitingProps): ReactNode {
  return (
    <Skeleton
      className="h-full w-full rounded-2xl"
      {...(label !== undefined && { role: 'status', 'aria-label': label })}
    />
  )
}

type WithoutTile = Exclude<TileRead['status'], 'ok'>

/** What a widget draws while it has no tile; `children` draws the tile. */
export function TileOfDevice(props: TileOfDeviceProps): ReactNode {
  const { deviceId, title, compact, children } = props
  const { t } = useTranslation()
  const { reload } = usePageTilesContext()
  const read = useTile(deviceId)
  if (read.status === 'ok' && deviceId !== undefined) return children(read.tile, deviceId)
  const name = title ?? t('dashboards.tile.device')
  const missing = (icon: LucideIcon, value: string, link?: ReactNode): ReactNode =>
    compact ? (
      <CompactTile
        look="missing"
        icon={<IconTile icon={icon} className={UNKNOWN_ICON} />}
        name={name}
        value={value}
        line={compact}
      >
        {link}
      </CompactTile>
    ) : (
      <MissingTile icon={icon} name={name} line={link ?? value} />
    )
  const drawn: Readonly<Record<WithoutTile, ReactNode>> = {
    pending: <Waiting />,
    failed: missing(RefreshCw, t('dashboards.tile.notRead'), <NotReadLink onPress={reload} />),
    gone: missing(CircleSlash, t('dashboards.tile.unavailable')),
  }
  return read.status === 'ok' ? null : drawn[read.status]
}
