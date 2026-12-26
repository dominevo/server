/** A device as a tile. It draws what the hub says and never asks what type the device is. */
import type { DeviceTile } from '@dominevo/types'
import type { DashboardWidgetLook } from '@dominevo/types/client'
import { Skeleton } from '@dominevo/ui-library'
import { CircleHelp, CircleSlash, CloudOff, type LucideIcon, RefreshCw } from 'lucide-react'
import { createContext, type ReactNode, useContext } from 'react'
import { useTranslation } from 'react-i18next'
import { type TileRead, usePageTilesContext, useTile } from '../data/page-tiles'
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
  const { deviceId, tile, title, look, restingLine } = props
  const { t } = useTranslation()
  const commands = useTileCommands(deviceId, tile)
  const { ref, size } = useElementSize<HTMLDivElement>()
  const icon = useIcon(look?.icon, tile.icon)
  const hidden = useContext(ControlsHidden)
  const name = title ?? tile.name
  if (tile.state === 'offline') {
    return (
      <MissingTile look="offline" icon={CloudOff} name={name} line={t('dashboards.tile.offline')} />
    )
  }
  const unknown = tile.state === 'unknown' && restingLine === undefined
  const lit = !unknown && tile.lit === true && tile.tone !== 'muted'
  const line =
    tile.state === 'unknown'
      ? (restingLine ?? t('dashboards.tile.unknown'))
      : knownLine(tile) || restingLine
  const accent = isResting(tile, lit) ? look?.accent : undefined
  const shown = shownControls(
    tile,
    size ? size.width - PADDING_PX : Number.POSITIVE_INFINITY,
    size?.height ?? 0,
  )
  return (
    <TileFrame
      ref={ref}
      look={unknown ? 'unknown' : lit ? 'lit' : 'plain'}
      icon={
        // The icon of a lock or a door shows a state: an unknown one is a question mark.
        <IconTile
          icon={unknown ? CircleHelp : icon}
          className={
            unknown ? UNKNOWN_ICON : accent ? TONE_FILL[accent] : toneClass(tile.tone, lit)
          }
        />
      }
      name={name}
      nameHidden={look?.title === 'hidden'}
      line={
        commands.problem === null ? (
          line
        ) : (
          <span role="status" className="text-danger">
            {commands.problem}
          </span>
        )
      }
    >
      {!hidden && <TileControls tile={tile} commands={commands} shown={shown} />}
    </TileFrame>
  )
}

export interface TileOfDeviceProps {
  readonly deviceId: number | undefined
  readonly title?: string | undefined
  readonly children: (tile: DeviceTile, deviceId: number) => ReactNode
}

export function Waiting(): ReactNode {
  return <Skeleton className="h-full w-full rounded-2xl" />
}

type WithoutTile = Exclude<TileRead['status'], 'ok'>

/** What a widget draws while it has no tile; `children` draws the tile. */
export function TileOfDevice({ deviceId, title, children }: TileOfDeviceProps): ReactNode {
  const { t } = useTranslation()
  const { reload } = usePageTilesContext()
  const read = useTile(deviceId)
  if (read.status === 'ok' && deviceId !== undefined) return children(read.tile, deviceId)
  const drawn: Readonly<Record<WithoutTile, ReactNode>> = {
    pending: <Waiting />,
    failed: (
      <MissingTile
        icon={RefreshCw}
        name={title ?? t('dashboards.tile.device')}
        line={<NotReadLink onPress={reload} />}
      />
    ),
    gone: (
      <MissingTile
        name={title ?? t('dashboards.tile.device')}
        line={t('dashboards.tile.unavailable')}
      />
    ),
  }
  return read.status === 'ok' ? null : drawn[read.status]
}
