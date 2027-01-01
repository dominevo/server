/** The numbers of an energy system as they are written. Pure: the page and the app share it. */
import { numberText } from '../widgets/number-text'
import { withUnit } from './tenths'

export interface EnergyAmount {
  readonly unit: 'W' | '%'
  readonly amount: number
}

/** "4.2 kW", "78%"; a dash for what the system does not know. */
export function energyText(value: EnergyAmount | null, language: string): string {
  if (value === null) return '—'
  return value.unit === '%'
    ? withUnit(value.amount, '%', language)
    : `${numberText(value.amount / 1000, null, language)} kW` // i18n-ignore: unit symbol
}
