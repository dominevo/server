/**
 * The words a provider puts on a fault or a consumable (planning#851), as
 * `vocab` phrases: the English a provider states and the key a notification
 * words it from, in the recipient's language. The `vocab` English catalog is
 * generated from this table (`scripts/lib/vocab-catalog-english.ts`); the other
 * languages are the hand-kept files beside it.
 *
 * A provider spreads `keyedLabel(PROVIDER_LABELS.x)` onto its fault or item, so
 * the English and the key can never name different texts.
 */
import type { Phrase } from './phrase.js'

export const PROVIDER_LABELS = {
  veluxUnreachable: { key: 'vocab:fault.velux.unreachable', en: 'Gateway unreachable' },
  veluxAuthFailed: { key: 'vocab:fault.velux.authFailed', en: 'Gateway login refused' },
  veluxConnectionLost: { key: 'vocab:fault.velux.connectionLost', en: 'Gateway session down' },
  homecomFault: { key: 'vocab:fault.homecom.generic', en: 'HomeCom fault {code}' },
  mowerChargingPausedCold: {
    key: 'vocab:fault.dreame.mower.chargingPausedCold',
    en: 'Charging paused: battery too cold',
  },
  petkitFoodTank: { key: 'vocab:consumable.petkit.foodTank', en: 'Food in the tank' },
  petkitDesiccant: { key: 'vocab:consumable.petkit.desiccant', en: 'Desiccant' },
  dreameCleanWater: { key: 'vocab:consumable.dreame.cleanWater', en: 'Clean water tank' },
  dreameDirtyWater: { key: 'vocab:consumable.dreame.dirtyWater', en: 'Dirty water tank' },
  dreameDetergent: { key: 'vocab:consumable.dreame.detergent', en: 'Detergent' },
  dreameDustBin: { key: 'vocab:consumable.dreame.dustBin', en: 'Dust bin' },
  mowerBlade: { key: 'vocab:consumable.dreame.mower.blade', en: 'Blade' },
  mowerBrush: { key: 'vocab:consumable.dreame.mower.brush', en: 'Brush' },
  mowerMaintenance: { key: 'vocab:consumable.dreame.mower.maintenance', en: 'Maintenance' },
  kiaFuel: { key: 'vocab:consumable.kia.fuel', en: 'Fuel' },
  kiaService: { key: 'vocab:consumable.kia.service', en: 'Next service' },
  kiaWasherFluid: { key: 'vocab:consumable.kia.washerFluid', en: 'Washer fluid' },
  kiaBrakeFluid: { key: 'vocab:consumable.kia.brakeFluid', en: 'Brake fluid' },
  kiaKeyFobBattery: { key: 'vocab:consumable.kia.keyFobBattery', en: 'Key fob battery' },
} as const satisfies Readonly<Record<string, Phrase>>

/** The mower's consumable words, by the key its reading carries. */
export const MOWER_CONSUMABLE_PHRASES = {
  blade: PROVIDER_LABELS.mowerBlade,
  brush: PROVIDER_LABELS.mowerBrush,
  maintenance: PROVIDER_LABELS.mowerMaintenance,
} as const satisfies Readonly<Record<string, Phrase>>
