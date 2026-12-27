/** The energy of the house now: what the sun gives, what the grid, the house and the battery do. */
import {
  type DeviceTile,
  type EnergySystemStatus,
  EnergySystemStatusSchema,
  HeatPumpStatusSchema,
} from '@dominevo/types'
import type { DashboardWidgetLook } from '@dominevo/types/client'
import {
  CardIcon,
  cn,
  energyTodayOf,
  heatPumpLinkOf,
  type LinkedHeatPump,
  linkedHeatPumpOf,
  Skeleton,
  useTrpcClient,
  withLinkedHeatPump,
} from '@dominevo/ui-library'
import { CloudOff, Zap } from 'lucide-react'
import { Fragment, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useDeviceStatus } from '../data/use-device-status'
import { useWidgetRead, type WidgetRead } from '../data/widget-read'
import { type EnergyNode, energyNodes } from './energy-nodes'
import { numberText } from './number-text'
import { MissingTile, NotReadLink, TileOfDevice, UNKNOWN_ICON } from './TileCard'
import { TileFrame, TONE_FILL } from './TileFrame'
import { TileIcon } from './TileIcon'
import { withUnit } from './tenths'
import { type SizedWidgetProps, textSetting } from './widget-props'

const GLYPHS: Readonly<Record<EnergyNode['id'], Parameters<typeof CardIcon>[0]['glyph']>> = {
  solar: 'solar',
  grid: 'grid',
  house: 'home',
  heatPump: 'heatPump',
  storage: 'battery',
}

/** "4.2 kW", "78%"; a dash for what the system does not know. */
function valueText(value: EnergyNode['value'], language: string): string {
  if (value === null) return '—'
  return value.unit === '%'
    ? withUnit(value.amount, '%', language)
    : `${numberText(value.amount / 1000, null, language)} kW` // i18n-ignore: unit symbol
}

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
        <CardIcon glyph={GLYPHS[id]} className="size-5" />
      </span>
      <span className="mt-1.5 text-sm font-semibold leading-4.5 whitespace-nowrap tabular-nums text-foreground">
        {valueText(value, i18n.language)}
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

/** "Today 18.4 kWh produced", or what came from the grid where nothing is produced. */
function useTodayText(): (status: EnergySystemStatus) => string {
  const { t, i18n } = useTranslation()
  return (status) => {
    const today = energyTodayOf(status)
    const produced = today?.producedKwh ?? null
    const imported = today?.importedKwh ?? null
    const text = (kwh: number): string => numberText(kwh, null, i18n.language)
    if (produced !== null) return t('dashboards.energy.produced', { kwh: text(produced) })
    return imported === null ? '' : t('dashboards.energy.imported', { kwh: text(imported) })
  }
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

const LINK_READ_MS = 5 * 60_000
/** The hub has just started and does not know its links yet. */
const LINK_SOON_MS = 10_000
/** The widget says nothing of the day of the heat pump. */
const NO_DAY = { thermalKwh: null, electricalKwh: null }

/**
 * The heat pump of a system that is linked to another device (D1076), read as the energy card reads
 * it: from that device only, and unknown when it does not answer. Null while no link is known.
 */
function useLinkedPump(deviceId: number): LinkedHeatPump | null {
  const client = useTrpcClient()
  const links = useWidgetRead({
    key: ['cap-links', deviceId],
    everyMs: (last) => (last?.status === 'not-loaded' ? LINK_SOON_MS : LINK_READ_MS),
    read: () => client.coreBlocks.getCapLinks.query({ deviceId }),
  })
  const link = heatPumpLinkOf(links.status === 'ok' ? links.data : undefined)
  const isLinked = link.status === 'linked'
  const pump = useDeviceStatus({
    cap: 'heat-pump-status',
    deviceId: isLinked ? link.sourceDeviceId : deviceId,
    read: (input) => client.heatPumpStatus.getStatus.query(input),
    schema: HeatPumpStatusSchema,
    enabled: isLinked,
  })
  if (!isLinked) return null
  return linkedHeatPumpOf(pump.status === 'ok' ? (pump.data ?? undefined) : undefined, NO_DAY)
}

interface EnergyOfProps extends Omit<EnergyTileProps, 'read'> {
  readonly deviceId: number
}

function EnergyOf({ deviceId, ...props }: EnergyOfProps): ReactNode {
  const client = useTrpcClient()
  const read = useDeviceStatus({
    cap: 'energy-system',
    deviceId,
    read: (input) => client.energySystem.getStatus.query(input),
    schema: EnergySystemStatusSchema,
  })
  const linked = useLinkedPump(deviceId)
  const shown =
    linked !== null && read.status === 'ok' && read.data !== null
      ? { ...read, data: withLinkedHeatPump(read.data, linked) }
      : read
  return <EnergyTile read={shown} {...props} />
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
