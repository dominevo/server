/** The energy of the house now: what the sun gives, what the grid, the house and the battery do. */
import type { DeviceTile, EnergySystemStatus } from '@dominevo/types'
import type { DashboardWidgetLook } from '@dominevo/types/client'
import { CardIcon, cn, Skeleton } from '@dominevo/ui-library'
import { CloudOff, Zap } from 'lucide-react'
import { Fragment, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { WidgetRead } from '../data/widget-read'
import { type EnergyNode, energyNodes } from './energy-nodes'
import { ENERGY_GLYPHS, energyText, useEnergy, useTodayText } from './energy-read'
import { MissingTile, NotReadLink, TileOfDevice, UNKNOWN_ICON } from './TileCard'
import { TileFrame, TONE_FILL } from './TileFrame'
import { TileIcon } from './TileIcon'
import { type SizedWidgetProps, textSetting } from './widget-props'

function Node({ node }: { readonly node: EnergyNode }): ReactNode {
  const { t, i18n } = useTranslation()
  const { id, value, flow, tone } = node
  const name = t(`uiLibrary.deviceCard.energy.${id}`)
  return (
    <li className="flex min-w-10 flex-col items-center text-center">
      <span
        className={cn(
          'grid size-10 place-items-center rounded-lg',
          value === null ? UNKNOWN_ICON : TONE_FILL[tone],
        )}
      >
        <CardIcon glyph={ENERGY_GLYPHS[id]} className="size-5" />
      </span>
      <span className="mt-1.5 text-sm font-semibold leading-4.5 whitespace-nowrap tabular-nums text-foreground">
        {energyText(value, i18n.language)}
      </span>
      <span className="text-xs leading-4 text-foreground-muted">
        {flow === null ? (
          name
        ) : (
          <>
            <span className="sr-only">{`${name}, `}</span>
            {t(`uiLibrary.deviceCard.energy.${flow}`)}
          </>
        )}
      </span>
    </li>
  )
}

function Nodes({ status }: { readonly status: EnergySystemStatus }): ReactNode {
  const { t } = useTranslation()
  const nodes = energyNodes(status)
  if (nodes.length === 0) {
    return <p className="text-xs text-foreground-muted">{t('dashboards.energy.nothing')}</p>
  }
  return (
    <div className="flex h-full items-center">
      <ul className="flex w-full items-start justify-between">
        {nodes.map((node, at) => (
          <Fragment key={node.id}>
            {at > 0 && (
              <li
                aria-hidden
                className="mx-1 mt-5 min-w-0 flex-1 border-t-2 border-dashed border-border-strong"
              />
            )}
            <Node node={node} />
          </Fragment>
        ))}
      </ul>
    </div>
  )
}

interface EnergyTileProps {
  readonly read: WidgetRead<EnergySystemStatus | null>
  readonly tile: DeviceTile
  readonly name: string
  readonly look: DashboardWidgetLook | undefined
}

function EnergyTile({ read, tile, name, look }: EnergyTileProps): ReactNode {
  const { t } = useTranslation()
  const todayText = useTodayText()
  if (read.status === 'denied') {
    return <MissingTile name={name} line={t('dashboards.tile.unavailable')} />
  }
  if (read.status === 'failed') {
    return <MissingTile icon={Zap} name={name} line={<NotReadLink onPress={read.retry} />} />
  }
  const status = read.status === 'ok' ? read.data : null
  const isUnknown = read.status === 'ok' && status === null
  return (
    <TileFrame
      look={isUnknown ? 'unknown' : 'plain'}
      icon={<TileIcon tile={tile} look={look} unknown={isUnknown} />}
      name={name}
      nameHidden={look?.title === 'hidden'}
      line={isUnknown ? t('dashboards.tile.unknown') : status && todayText(status)}
    >
      <div className="absolute inset-x-3 top-15 bottom-3">
        {read.status === 'pending' && <Skeleton className="h-full w-full" />}
        {status && <Nodes status={status} />}
      </div>
    </TileFrame>
  )
}

interface EnergyOfProps extends Omit<EnergyTileProps, 'read'> {
  readonly deviceId: number
}

function EnergyOf({ deviceId, ...props }: EnergyOfProps): ReactNode {
  return <EnergyTile read={useEnergy(deviceId)} {...props} />
}

export function EnergyWidget({ widget }: SizedWidgetProps): ReactNode {
  const { t } = useTranslation()
  const title = textSetting(widget, 'title')
  return (
    <TileOfDevice deviceId={widget.devices[0]} title={title}>
      {(tile, deviceId) => {
        const name = title ?? tile.name
        if (tile.state === 'offline') {
          const line = t('dashboards.tile.offline')
          return <MissingTile look="offline" icon={CloudOff} name={name} line={line} />
        }
        return <EnergyOf deviceId={deviceId} tile={tile} name={name} look={widget.look} />
      }}
    </TileOfDevice>
  )
}
