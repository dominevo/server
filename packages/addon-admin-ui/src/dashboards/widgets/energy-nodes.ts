/**
 * The parts of an energy system as they are drawn: only those it has, what each does now. Pure, and
 * without the component library: the page and the app share it.
 */
import { batteryTone, type EnergySystemStatus, type HeroTone } from '@dominevo/types'

/** The words and the pictures of a part, in the vocabulary of the energy card. */
type NodeWord = 'solar' | 'grid' | 'house' | 'storage' | 'heatPump'
type FlowWord = 'import' | 'export' | 'charging' | 'discharging'

export interface EnergyNode {
  readonly id: NodeWord
  /** Null when the system has the part and does not know. */
  readonly value: { readonly unit: 'W' | '%'; readonly amount: number } | null
  /** Which way it goes, for a part that has two. */
  readonly flow: FlowWord | null
  readonly tone: HeroTone
}

/** Below this a part is drawn still, as on the energy card: a spec holds the two numbers together. */
export const STILL_BELOW_W = 50

const energyIsStill = (power: number | null): boolean =>
  power === null || Math.abs(power) < STILL_BELOW_W

const watts = (amount: number | null): EnergyNode['value'] =>
  amount === null ? null : { unit: 'W', amount: Math.abs(amount) }

/** In colour while something goes through it. */
const toneOf = (power: number | null, tone: HeroTone): HeroTone =>
  energyIsStill(power) ? 'muted' : tone

const flowOf = (power: number | null, into: FlowWord, out: FlowWord): FlowWord | null =>
  power === null || energyIsStill(power) ? null : power > 0 ? into : out

/** What feeds the house comes before it, what it feeds after it. */
export function energyNodes(status: EnergySystemStatus): readonly EnergyNode[] {
  const solarW = status.solar?.powerW ?? null
  const gridW = status.grid?.powerW ?? null
  const houseW = status.house?.powerW ?? null
  const heatPumpW = status.heatPump?.powerW ?? null
  // The system says + for charging, which takes power out of the house: here + feeds it.
  const storageW = status.storage?.powerW ?? null
  const batteryW = storageW === null ? null : -storageW
  const batteryPct = status.storage?.stateOfChargePct ?? null
  const nodes: readonly (EnergyNode | null)[] = [
    status.solar && {
      id: 'solar',
      value: watts(solarW),
      flow: null,
      tone: toneOf(solarW, 'warning'),
    },
    status.grid && {
      id: 'grid',
      value: watts(gridW),
      flow: flowOf(gridW, 'import', 'export'),
      tone: toneOf(gridW, 'info'),
    },
    status.house && {
      id: 'house',
      value: watts(houseW),
      flow: null,
      tone: toneOf(houseW, 'primary'),
    },
    status.heatPump && {
      id: 'heatPump',
      value: watts(heatPumpW),
      flow: null,
      tone: toneOf(heatPumpW, 'heat'),
    },
    status.storage && {
      id: 'storage',
      value: batteryPct === null ? watts(batteryW) : { unit: '%', amount: batteryPct },
      flow: flowOf(batteryW, 'discharging', 'charging'),
      tone: batteryPct === null ? toneOf(batteryW, 'success') : batteryTone(batteryPct),
    },
  ]
  return nodes.filter((node) => node !== null)
}
