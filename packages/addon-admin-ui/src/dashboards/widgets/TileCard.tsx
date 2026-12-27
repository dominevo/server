/** A device as a tile. It draws what the hub says and never asks what type the device is. */
import type { DeviceTile } from '@dominevo/types'
import type { DashboardWidgetLook } from '@dominevo/types/client'
import { Skeleton } from '@dominevo/ui-library'
import { CircleHelp, CircleSlash, CloudOff, type LucideIcon, RefreshCw } from 'lucide-react'
import { createContext, type ReactNode, useContext } from 'react'
import { useTranslation } from 'react-i18next'
import { type TileRead, usePageTilesContext, useTile } from '../data/page-tiles'
import type { GridSize } from '../model/layout'
import { CompactTile, type CompactTileProps } from './CompactTile'
import { LargeControls } from './large/LargeControls'
import { largeFormFor } from './large/large-form'
import { PlayerTile } from './large/PlayerTile'
import { TileControls } from './TileControls'
import {
  IconTile,
  TileFrame,
  type TileFrameProps,
  TONE_FILL,
  toneClass,
  useIcon,
} from './TileFrame'
import { shownControls } from './tile-controls'
import { useElementSize } from './use-element-size'
import { useTileCommands } from './use-tile-commands'

const PADDING_PX = 24

export const UNKNOWN_ICON = 'border border-dashed border-foreground-subtle text-foreground-subtle'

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

export interface TileLinkProps {
  readonly onPress: () => void
  /** What stands in its place in the editor, where a widget is a picture of itself. */
  readonly inPicture: ReactNode
  readonly children: ReactNode
}

/** The widgets are drawn in the editor: nothing in them can be pressed. */
export const PictureOnly = createContext(false)

export function TileLink({ onPress, inPicture, children }: TileLinkProps): ReactNode {
  if (useContext(PictureOnly)) return inPicture
  return (
    // ui-check-ok: a text link inside the line of a tile
    <button type="button" className="cursor-pointer text-left underline" onClick={onPress}>
      {children}
    </button>
  )
}

/** Of anything that was not read. */
export function NotReadLink({ onPress }: Pick<TileLinkProps, 'onPress'>): ReactNode {
  const { t } = useTranslation()
  return (
    <TileLink onPress={onPress} inPicture={t('dashboards.tile.notRead')}>
      {t('dashboards.tile.readFailed')}
    </TileLink>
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
}

/** "On · 60%": the state and the value, once each. */
function knownLine({ stateText, value }: DeviceTile): string {
  const texts = [stateText.text, value?.text ?? '']
  return [...new Set(texts.filter((text) => text !== '' && text !== '—'))].join(' · ')
}

/** Not on, and nothing wrong: the only time the icon has the colour chosen for it. */
const isResting = ({ tone }: DeviceTile, lit: boolean): boolean =>
  !lit && tone !== 'danger' && tone !== 'warning'

export function TileCard(props: TileCardProps): ReactNode {
  const { deviceId, tile, title, look, restingLine, size: cells, compact } = props
  const { t } = useTranslation()
  const commands = useTileCommands(deviceId, tile)
  const { ref, size } = useElementSize<HTMLDivElement>()
  const icon = useIcon(look?.icon, tile.icon)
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
  const lit = !unknown && tile.lit === true && tile.tone !== 'muted'
  const line =
    tile.state === 'unknown'
      ? (restingLine ?? t('dashboards.tile.unknown'))
      : knownLine(tile) || (restingLine ?? '')
  const accent = isResting(tile, lit) ? look?.accent : undefined
  const shown = shownControls(
    tile,
    size ? size.width - PADDING_PX : Number.POSITIVE_INFINITY,
    size?.height ?? 0,
  )
  const frame = unknown ? 'unknown' : lit ? 'lit' : 'plain'
  const iconTile = (
    // The icon of a lock or a door shows a state: an unknown one is a question mark.
    <IconTile
      icon={unknown ? CircleHelp : icon}
      className={unknown ? UNKNOWN_ICON : accent ? TONE_FILL[accent] : toneClass(tile.tone, lit)}
    />
  )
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

export function Waiting(): ReactNode {
  return <Skeleton className="h-full w-full rounded-2xl" />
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
