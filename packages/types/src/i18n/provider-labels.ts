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
  hmEthConnection: {
    key: 'vocab:fault.homematic.hbRfEthConnection',
    en: 'HB-RF-ETH connection lost',
  },
  hmLowVoltage: { key: 'vocab:fault.homematic.lowVoltage', en: 'CCU supply voltage low' },
  hmRfdRestart: { key: 'vocab:fault.homematic.rfdRestart', en: 'The radio service restarted' },
  hmRegaRestart: { key: 'vocab:fault.homematic.regaRestart', en: 'The ReGa service restarted' },
  hmNoInternet: { key: 'vocab:fault.homematic.noInternet', en: 'The CCU has no internet' },
  hmUncleanShutdown: {
    key: 'vocab:fault.homematic.uncleanShutdown',
    en: 'The CCU shut down uncleanly',
  },
  hmRadioUnreachable: {
    key: 'vocab:fault.homematic.radioUnreachable',
    en: 'Several radio devices became unreachable',
  },
  hmRadioSilent: { key: 'vocab:fault.homematic.radioSilent', en: 'No radio events received' },
  hmUnreach: { key: 'vocab:fault.homematic.unreach', en: 'Device unreachable' },
  hmStickyUnreach: {
    key: 'vocab:fault.homematic.stickyUnreach',
    en: 'Device was unreachable (not acknowledged)',
  },
  hmLowBat: { key: 'vocab:fault.homematic.lowBat', en: 'Battery low' },
  hmConfigPending: { key: 'vocab:fault.homematic.configPending', en: 'Configuration pending' },
  hmDutyCycle: { key: 'vocab:fault.homematic.dutyCycle', en: 'Radio duty cycle exhausted' },
  hmDeviceError: { key: 'vocab:fault.homematic.deviceError', en: 'Device error: {name}' },
  hmUnreachNamed: {
    key: 'vocab:fault.homematic.named.unreach',
    en: '{device}: Device unreachable',
  },
  hmStickyUnreachNamed: {
    key: 'vocab:fault.homematic.named.stickyUnreach',
    en: '{device}: Device was unreachable (not acknowledged)',
  },
  hmLowBatNamed: { key: 'vocab:fault.homematic.named.lowBat', en: '{device}: Battery low' },
  hmConfigPendingNamed: {
    key: 'vocab:fault.homematic.named.configPending',
    en: '{device}: Configuration pending',
  },
  hmDutyCycleNamed: {
    key: 'vocab:fault.homematic.named.dutyCycle',
    en: '{device}: Radio duty cycle exhausted',
  },
  hmDeviceErrorNamed: {
    key: 'vocab:fault.homematic.named.deviceError',
    en: '{device}: Device error: {name}',
  },
  hmUnreachCcu: { key: 'vocab:fault.homematic.ccu.unreach', en: 'CCU: Device unreachable' },
  hmStickyUnreachCcu: {
    key: 'vocab:fault.homematic.ccu.stickyUnreach',
    en: 'CCU: Device was unreachable (not acknowledged)',
  },
  hmLowBatCcu: { key: 'vocab:fault.homematic.ccu.lowBat', en: 'CCU: Battery low' },
  hmConfigPendingCcu: {
    key: 'vocab:fault.homematic.ccu.configPending',
    en: 'CCU: Configuration pending',
  },
  hmDutyCycleCcu: {
    key: 'vocab:fault.homematic.ccu.dutyCycle',
    en: 'CCU: Radio duty cycle exhausted',
  },
  hmDeviceErrorCcu: {
    key: 'vocab:fault.homematic.ccu.deviceError',
    en: 'CCU: Device error: {name}',
  },
  hmCcuAlarm: { key: 'vocab:fault.homematic.ccuAlarm', en: 'CCU alarm: {name}' },
  dreameVacuumFault10: { key: 'vocab:fault.dreame.vacuum.10', en: 'Water tank empty' },
  dreameVacuumFault11: { key: 'vocab:fault.dreame.vacuum.11', en: 'Dust box full' },
  dreameVacuumFault12: { key: 'vocab:fault.dreame.vacuum.12', en: 'Main brush error' },
  dreameVacuumFault13: { key: 'vocab:fault.dreame.vacuum.13', en: 'Side brush error' },
  dreameVacuumFault14: { key: 'vocab:fault.dreame.vacuum.14', en: 'Fan error' },
  dreameVacuumFault15: { key: 'vocab:fault.dreame.vacuum.15', en: 'Left wheel motor error' },
  dreameVacuumFault16: { key: 'vocab:fault.dreame.vacuum.16', en: 'Right wheel motor error' },
  dreameVacuumFault18: { key: 'vocab:fault.dreame.vacuum.18', en: 'Robot lifted' },
  dreameVacuumFault20: { key: 'vocab:fault.dreame.vacuum.20', en: 'Battery low' },
  dreameVacuumFault21: { key: 'vocab:fault.dreame.vacuum.21', en: 'Charging fault' },
  dreameVacuumFault24: { key: 'vocab:fault.dreame.vacuum.24', en: 'Camera blocked' },
  dreameVacuumFault51: { key: 'vocab:fault.dreame.vacuum.51', en: 'Filter blocked' },
  dreameVacuumFault69: { key: 'vocab:fault.dreame.vacuum.69', en: 'Mop removed' },
  dreameVacuumFault76: {
    key: 'vocab:fault.dreame.vacuum.76',
    en: 'Dirty water tank not installed',
  },
  dreameVacuumFault80: { key: 'vocab:fault.dreame.vacuum.80', en: 'Robot stuck' },
  dreameVacuumFault86: { key: 'vocab:fault.dreame.vacuum.86', en: 'Dirty water tank full' },
  dreameVacuumFault101: { key: 'vocab:fault.dreame.vacuum.101', en: 'Dust bin full' },
  dreameVacuumFault102: { key: 'vocab:fault.dreame.vacuum.102', en: 'Dust bin open' },
  dreameVacuumFault105: { key: 'vocab:fault.dreame.vacuum.105', en: 'Wastewater tank full' },
  dreameVacuumFault107: { key: 'vocab:fault.dreame.vacuum.107', en: 'Clean water tank empty' },
  dreameVacuumFault114: {
    key: 'vocab:fault.dreame.vacuum.114',
    en: 'Washboard filter needs cleaning',
  },
  dreameVacuumFault117: { key: 'vocab:fault.dreame.vacuum.117', en: 'Station disconnected' },
  dreameVacuumFault120: { key: 'vocab:fault.dreame.vacuum.120', en: 'Mop pads missing' },
  dreameVacuumFault121: { key: 'vocab:fault.dreame.vacuum.121', en: 'Dust bag full' },
  dreameVacuumFault124: { key: 'vocab:fault.dreame.vacuum.124', en: 'Washboard not working' },
  dreameVacuumFault125: { key: 'vocab:fault.dreame.vacuum.125', en: 'Drainage failed' },
  dreameVacuumFault126: { key: 'vocab:fault.dreame.vacuum.126', en: 'Mop not detected' },
  dreameVacuumFault129: { key: 'vocab:fault.dreame.vacuum.129', en: 'Mop washing failed' },
  dreameVacuumFault1000: { key: 'vocab:fault.dreame.vacuum.1000', en: 'Return to charge failed' },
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

/** The vacuum's own error codes that have a catalog text; every other code keeps the vendor's name. */
export const DREAME_VACUUM_FAULT_PHRASES: Readonly<Record<number, Phrase>> = {
  10: PROVIDER_LABELS.dreameVacuumFault10,
  11: PROVIDER_LABELS.dreameVacuumFault11,
  12: PROVIDER_LABELS.dreameVacuumFault12,
  13: PROVIDER_LABELS.dreameVacuumFault13,
  14: PROVIDER_LABELS.dreameVacuumFault14,
  15: PROVIDER_LABELS.dreameVacuumFault15,
  16: PROVIDER_LABELS.dreameVacuumFault16,
  18: PROVIDER_LABELS.dreameVacuumFault18,
  20: PROVIDER_LABELS.dreameVacuumFault20,
  21: PROVIDER_LABELS.dreameVacuumFault21,
  24: PROVIDER_LABELS.dreameVacuumFault24,
  51: PROVIDER_LABELS.dreameVacuumFault51,
  69: PROVIDER_LABELS.dreameVacuumFault69,
  76: PROVIDER_LABELS.dreameVacuumFault76,
  80: PROVIDER_LABELS.dreameVacuumFault80,
  86: PROVIDER_LABELS.dreameVacuumFault86,
  101: PROVIDER_LABELS.dreameVacuumFault101,
  102: PROVIDER_LABELS.dreameVacuumFault102,
  105: PROVIDER_LABELS.dreameVacuumFault105,
  107: PROVIDER_LABELS.dreameVacuumFault107,
  114: PROVIDER_LABELS.dreameVacuumFault114,
  117: PROVIDER_LABELS.dreameVacuumFault117,
  120: PROVIDER_LABELS.dreameVacuumFault120,
  121: PROVIDER_LABELS.dreameVacuumFault121,
  124: PROVIDER_LABELS.dreameVacuumFault124,
  125: PROVIDER_LABELS.dreameVacuumFault125,
  126: PROVIDER_LABELS.dreameVacuumFault126,
  129: PROVIDER_LABELS.dreameVacuumFault129,
  1000: PROVIDER_LABELS.dreameVacuumFault1000,
}
