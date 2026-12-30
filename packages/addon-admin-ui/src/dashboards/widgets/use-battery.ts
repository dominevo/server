/** The battery of a device, and what there is to say of it. */
import {
  type BatteryStatus,
  BatteryStatusSchema,
  batteryTone,
  type HeroTone,
} from '@dominevo/types'
import type { DashboardWidgetLook } from '@dominevo/types/client'
import {
  BATTERY_BADGE_LOW_KEY,
  BATTERY_BADGE_NORMAL_KEY,
  binaryBatteryIsLow,
  type ProgressTone,
  useTrpcClient,
} from '@dominevo/ui-library'
import type { LucideIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useDeviceStatus } from '../data/use-device-status'
import type { WidgetRead } from '../data/widget-read'
import { withUnit } from '../model/tenths'
import { useIcon } from './TileFrame'
import { fieldIcon, fieldWord, valueWord } from './vocab-words'

const CAP = 'battery'

/**
 * What the cell is doing, in a word of the vocabulary; null when there is nothing to say of it. Only
 * `chargeState` tells: a device on the mains or on a panel may be full, or not charging.
 */
const chargeOf = ({ chargeState }: BatteryStatus): 'charging' | 'full' | null =>
  chargeState === 'full' || chargeState === 'charging' ? chargeState : null

const BAR_TONES: Readonly<Record<ReturnType<typeof batteryTone>, ProgressTone>> = {
  success: 'success',
  warning: 'warning',
  danger: 'danger',
  primary: 'primary',
  heat: 'primary',
  info: 'primary',
  muted: 'primary',
}

export function useBattery(deviceId: number): WidgetRead<BatteryStatus | null> {
  const client = useTrpcClient()
  return useDeviceStatus({
    cap: CAP,
    deviceId,
    read: (input) => client.battery.getStatus.query(input),
    schema: BatteryStatusSchema,
  })
}

export interface BatteryFacts {
  /** `null` = the device has not reported it. */
  readonly level: number | null
  /** It only says low or normal: `level` is no number to show, nor to draw. */
  readonly binary: boolean
  /** "12%", or "Low" of a source that has no number. */
  readonly value: string
  /** "Charging" or "Full", when it says so. */
  readonly charge: string | null
  /** "Battery" */
  readonly word: string
  readonly icon: LucideIcon
  readonly fill: HeroTone
  readonly barTone: ProgressTone
}

/** `status` is `null` while nothing is read, or when nothing was reported. */
export function useBatteryFacts(
  status: BatteryStatus | null,
  look: DashboardWidgetLook | undefined,
): BatteryFacts {
  const { t, i18n } = useTranslation()
  const charge = status && chargeOf(status)
  const icon = useIcon(look?.icon, fieldIcon(CAP, charge === 'charging' ? 'chargeState' : 'level'))
  const level = status?.level ?? null
  const binary = status?.binary === true
  const tone = batteryTone(level)
  return {
    level,
    binary,
    value:
      level === null || !binary
        ? withUnit(level, '%', i18n.language)
        : t(binaryBatteryIsLow(level) ? BATTERY_BADGE_LOW_KEY : BATTERY_BADGE_NORMAL_KEY),
    charge: charge && valueWord(CAP, 'chargeState', charge, i18n.language),
    word: fieldWord(CAP, 'level', i18n.language) ?? '',
    icon,
    fill: tone === 'success' && look?.accent ? look.accent : tone,
    barTone: BAR_TONES[tone],
  }
}
