/** An energy system as the widgets of it read it, and the words for its numbers. */
import {
  type EnergySystemStatus,
  EnergySystemStatusSchema,
  HeatPumpStatusSchema,
} from '@dominevo/types'
import {
  type CardIcon,
  energyTodayOf,
  heatPumpLinkOf,
  type LinkedHeatPump,
  linkedHeatPumpOf,
  useTrpcClient,
  withLinkedHeatPump,
} from '@dominevo/ui-library'
import { useTranslation } from 'react-i18next'
import { useDeviceStatus } from '../data/use-device-status'
import { useWidgetRead, type WidgetRead } from '../data/widget-read'
import { withUnit } from '../model/tenths'
import type { EnergyNode } from './energy-nodes'
import { numberText } from './number-text'

export const ENERGY_GLYPHS: Readonly<
  Record<EnergyNode['id'], Parameters<typeof CardIcon>[0]['glyph']>
> = {
  solar: 'solar',
  grid: 'grid',
  house: 'home',
  heatPump: 'heatPump',
  storage: 'battery',
}

/** "4.2 kW", "78%"; a dash for what the system does not know. */
export function energyText(value: EnergyNode['value'], language: string): string {
  if (value === null) return '—'
  return value.unit === '%'
    ? withUnit(value.amount, '%', language)
    : `${numberText(value.amount / 1000, null, language)} kW` // i18n-ignore: unit symbol
}

/** "Today 18.4 kWh produced", or what came from the grid where nothing is produced. */
export function useTodayText(): (status: EnergySystemStatus) => string {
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

/** With the heat pump that is linked to it; `null` = it has reported nothing. */
export function useEnergy(deviceId: number): WidgetRead<EnergySystemStatus | null> {
  const client = useTrpcClient()
  const read = useDeviceStatus({
    cap: 'energy-system',
    deviceId,
    read: (input) => client.energySystem.getStatus.query(input),
    schema: EnergySystemStatusSchema,
  })
  const linked = useLinkedPump(deviceId)
  return linked !== null && read.status === 'ok' && read.data !== null
    ? { ...read, data: withLinkedHeatPump(read.data, linked) }
    : read
}
