// AUTO-GENERATED — do not edit manually.
// Regenerate with: npx tsx scripts/generate-history-catalog.ts
/* eslint-disable */

import type {
  CapabilityHistoryField,
  CapabilityHistoryItems,
  CapabilityHistoryPrimary,
} from '../capabilities/capability-definition.js'
import { DeviceType } from '../device/device-type.js'

/**
 * Cap history catalog, projected from every `*.cap.ts` `history` block.
 * 53 caps with series (176 series), 37 caps answered `'none'`.
 * Field keys are `runtimeState` paths (`a.b` into fixed objects only).
 */
export const HISTORY_CATALOG: Readonly<Record<string, Readonly<Record<string, CapabilityHistoryField>>>> = {
  'air-quality-sensor': {
    'co2': { kind: 'gauge', unit: 'ppm', deadband: 5, quantity: 'concentration-volume' },
    'voc': { kind: 'gauge', unit: 'ppb', deadband: 5, quantity: 'concentration-ppb' },
    'pm25': { group: 'particulates', kind: 'gauge', unit: 'µg/m³', deadband: 1, quantity: 'concentration-mass' },
    'pm10': { group: 'particulates', kind: 'gauge', unit: 'µg/m³', deadband: 1, quantity: 'concentration-mass' },
    'aqi': { kind: 'gauge', unit: 'count', deadband: 1, quantity: 'index' },
  },
  'alarm-panel': {
    'state': { kind: 'enum', values: ['disarmed', 'armed_home', 'armed_away', 'armed_night', 'armed_vacation', 'armed_custom_bypass', 'arming', 'disarming', 'pending', 'triggered'] },
  },
  'ambient-light-sensor': {
    'illuminance': { kind: 'gauge', unit: 'lx', deadbandPct: 10, minIntervalMs: 60000, quantity: 'illuminance' },
  },
  'battery': {
    'charging': { kind: 'enum', values: ['dc', 'solar', 'none', 'unknown'] },
    'chargeState': { kind: 'enum', values: ['charging', 'full', 'idle', 'unknown'] },
    'level': { kind: 'gauge', unit: '%', quantity: 'percentage' },
    'voltage': { kind: 'gauge', unit: 'V', quantity: 'voltage' },
    'temperatureC': { kind: 'gauge', unit: '°C', quantity: 'temperature' },
  },
  'binary': {
    'on': { kind: 'boolean' },
  },
  'brightness': {
    'level': { kind: 'gauge', unit: '%', minIntervalMs: 0, quantity: 'percentage' },
  },
  'carbon-monoxide': {
    'detected': { kind: 'boolean' },
  },
  'climate-control': {
    'mode': { kind: 'enum', values: ['off', 'heat', 'cool', 'auto', 'heat_cool', 'fan_only', 'dry'] },
    'currentTemp': { group: 'temperature', kind: 'gauge', unit: '°C', deadband: 0.1, quantity: 'temperature' },
    'currentHumidity': { kind: 'gauge', unit: '%', deadband: 0.5, quantity: 'humidity' },
    'target': { group: 'temperature', kind: 'gauge', unit: '°C', minIntervalMs: 0, quantity: 'temperature' },
    'targetHigh': { group: 'target-range', kind: 'gauge', unit: '°C', minIntervalMs: 0, quantity: 'temperature' },
    'targetLow': { group: 'target-range', kind: 'gauge', unit: '°C', minIntervalMs: 0, quantity: 'temperature' },
  },
  'connectivity': {
    'connected': { kind: 'boolean' },
  },
  'contact': {
    'entryOpen': { kind: 'boolean' },
  },
  'cover': {
    'position': { kind: 'gauge', unit: '%', minIntervalMs: 0, quantity: 'percentage' },
  },
  'device-status': {
    'online': { kind: 'boolean' },
  },
  'dishwasher': {
    'filterCleaningDue': { kind: 'boolean' },
    'machineCareDue': { kind: 'boolean' },
    'progress': { kind: 'gauge', unit: '%', deadband: 2, quantity: 'percentage' },
    'state': { kind: 'enum', values: ['idle', 'running', 'paused', 'finished', 'error', 'unavailable'] },
    'operationState': { kind: 'enum', values: ['Inactive', 'Ready', 'DelayedStart', 'Run', 'Pause', 'ActionRequired', 'Finished', 'Error', 'Aborting'] },
    'remaining': { kind: 'gauge', unit: 's', minIntervalMs: 60000, rollup: 'none', quantity: 'duration' },
    'doorOpen': { kind: 'boolean' },
    'powerOn': { kind: 'boolean' },
  },
  'do-not-disturb': {
    'enabled': { kind: 'boolean' },
  },
  'energy-system': {
    'solar.powerW': { group: 'power-flow', kind: 'gauge', unit: 'W', deadband: 50, displayName: 'Solar power', quantity: 'power' },
    'solar.energyKwh': { kind: 'counter', unit: 'kWh', displayName: 'Solar energy', quantity: 'energy' },
    'grid.powerW': { group: 'power-flow', kind: 'gauge', unit: 'W', deadband: 50, displayName: 'Grid power', quantity: 'power' },
    'grid.importKwh': { kind: 'counter', unit: 'kWh', displayName: 'Grid import', quantity: 'energy' },
    'grid.exportKwh': { kind: 'counter', unit: 'kWh', displayName: 'Grid export', quantity: 'energy' },
    'house.powerW': { group: 'power-flow', kind: 'gauge', unit: 'W', deadband: 50, displayName: 'House power', quantity: 'power' },
    'house.energyKwh': { kind: 'counter', unit: 'kWh', displayName: 'House energy', quantity: 'energy' },
    'heatPump.powerW': { group: 'power-flow', kind: 'gauge', unit: 'W', deadband: 50, displayName: 'Heat pump power', quantity: 'power' },
    'heatPump.energyKwh': { kind: 'counter', unit: 'kWh', displayName: 'Heat pump energy', quantity: 'energy' },
    'storage.stateOfChargePct': { kind: 'gauge', unit: '%', deadband: 1, displayName: 'Storage charge', quantity: 'percentage' },
    'storage.storedKwh': { kind: 'gauge', unit: 'kWh', deadband: 0.05, displayName: 'Stored energy', quantity: 'energy' },
    'storage.capacityKwh': { kind: 'gauge', unit: 'kWh', deadband: 0.1, displayName: 'Storage capacity', quantity: 'energy' },
    'storage.powerW': { group: 'power-flow', kind: 'gauge', unit: 'W', deadband: 50, displayName: 'Storage power', quantity: 'power' },
    'storage.chargedKwh': { kind: 'counter', unit: 'kWh', displayName: 'Storage charged', quantity: 'energy' },
    'storage.dischargedKwh': { kind: 'counter', unit: 'kWh', displayName: 'Storage discharged', quantity: 'energy' },
    'storage.healthPct': { kind: 'gauge', unit: '%', deadband: 1, displayName: 'Storage health', quantity: 'percentage' },
  },
  'enum-sensor': {
    'value': { kind: 'enum', skipWhenSet: 'timestamp' },
  },
  'fan-control': {
    'speed': { kind: 'gauge', unit: '%', minIntervalMs: 0, quantity: 'percentage' },
    'oscillating': { kind: 'boolean' },
  },
  'flood': {
    'flooded': { kind: 'boolean' },
  },
  'gas': {
    'detected': { kind: 'boolean' },
  },
  'heat-pump-status': {
    'power.thermalW': { group: 'power', kind: 'gauge', unit: 'W', deadband: 50, displayName: 'Thermal power', quantity: 'power' },
    'power.electricalW': { group: 'power', kind: 'gauge', unit: 'W', deadband: 50, displayName: 'Electrical power', quantity: 'power' },
    'power.compressorPct': { kind: 'gauge', unit: '%', deadband: 2, displayName: 'Compressor', quantity: 'percentage' },
    'temperatures.supply': { group: 'loop', kind: 'gauge', unit: '°C', deadband: 0.5, displayName: 'Supply', quantity: 'temperature' },
    'temperatures.return': { group: 'loop', kind: 'gauge', unit: '°C', deadband: 0.5, displayName: 'Return', quantity: 'temperature' },
    'temperatures.outdoor': { kind: 'gauge', unit: '°C', deadband: 0.5, displayName: 'Outdoor', quantity: 'temperature' },
    'energy.thermalKwh': { kind: 'counter', unit: 'kWh', displayName: 'Thermal energy', quantity: 'energy' },
    'energy.electricalKwh': { kind: 'counter', unit: 'kWh', displayName: 'Electrical energy', quantity: 'energy' },
    'workingTime': { kind: 'counter', unit: 's', displayName: 'Working time', quantity: 'duration' },
    'heatDemand': { kind: 'enum', displayName: 'Heat demand', values: ['idle', 'ch', 'dhw', 'frost'] },
  },
  'heating-valve': {
    'position': { kind: 'gauge', unit: '%', deadband: 1, quantity: 'percentage' },
  },
  'humidifier': {
    'currentHumidity': { kind: 'gauge', unit: '%', deadband: 0.5, quantity: 'humidity' },
    'on': { kind: 'boolean' },
  },
  'humidity-sensor': {
    'humidity': { kind: 'gauge', unit: '%', deadband: 0.5, quantity: 'humidity' },
  },
  'intercom': {
    'talking': { kind: 'boolean' },
  },
  'lawn-mower-control': {
    'activity': { kind: 'enum', values: ['idle', 'mowing', 'paused', 'docked', 'error'] },
    'batteryLevel': { kind: 'gauge', unit: '%', deadband: 2, quantity: 'percentage' },
  },
  'location': {
    'latitude': { group: 'position', kind: 'gauge', unit: '°', deadband: 0.0002, rollup: 'none', rawRetentionDays: 365, displayName: 'Latitude', quantity: 'angle' },
    'longitude': { group: 'position', kind: 'gauge', unit: '°', deadband: 0.0002, rollup: 'none', rawRetentionDays: 365, displayName: 'Longitude', quantity: 'angle' },
    'speed': { kind: 'gauge', unit: 'm/s', deadband: 0.5, displayName: 'Speed', quantity: 'speed' },
  },
  'lock-control': {
    'state': { kind: 'enum', values: ['locked', 'unlocked', 'locking', 'unlocking', 'jammed', 'door-open'] },
  },
  'low-power-sleep': {
    'sleeping': { kind: 'boolean' },
  },
  'media-player': {
    'state': { kind: 'enum', values: ['off', 'on', 'idle', 'playing', 'paused', 'buffering', 'standby'] },
    'volumeLevel': { kind: 'gauge', unit: '%', deadband: 1, quantity: 'percentage' },
    'isMuted': { kind: 'boolean' },
  },
  'meter': {
    'value': { kind: 'counter', deadband: 0.001, minIntervalMs: 60000, quantity: 'device' },
  },
  'motion': {
    'detected': { kind: 'boolean', excludeDeviceTypes: [DeviceType.Camera] },
  },
  'navigation': {
    'mode': { kind: 'enum', values: ['idle', 'cleaning', 'spot', 'following', 'goto', 'returning', 'paused', 'unknown'] },
  },
  'network-link': {
    'type': { kind: 'enum', values: ['wifi', 'ethernet', 'cellular', 'thread', 'zigbee', 'unknown'] },
    'signal': { kind: 'gauge', unit: '%', deadband: 3, minIntervalMs: 60000, quantity: 'percentage' },
    'rssi': { kind: 'gauge', unit: 'dBm', deadband: 2, minIntervalMs: 60000, quantity: 'signal-level' },
  },
  'numeric-sensor': {
    'value': { kind: 'gauge', minIntervalMs: 30000, quantity: 'device' },
  },
  'pet-feeder': {
    'lowFood': { kind: 'boolean' },
    'feeding': { kind: 'boolean' },
    'eating': { kind: 'boolean' },
    'foodLevel': { kind: 'gauge', displayName: 'Food level', quantity: 'none' },
    'bowlFood': { kind: 'gauge', displayName: 'Food in the bowl', quantity: 'mass' },
    'food1': { kind: 'gauge', displayName: 'Hopper 1', quantity: 'none' },
    'food2': { kind: 'gauge', displayName: 'Hopper 2', quantity: 'none' },
    'batteryPower': { kind: 'gauge', unit: '%', deadband: 2, quantity: 'percentage' },
    'desiccantLeftDays': { kind: 'gauge', unit: 's', quantity: 'duration' },
  },
  'pet-fountain': {
    'empty': { kind: 'boolean' },
    'waterLevel': { kind: 'gauge', unit: '%', deadband: 1, quantity: 'percentage' },
    'waterVolume': { kind: 'gauge', unit: 'L', quantity: 'volume' },
  },
  'power-meter': {
    'power': { kind: 'gauge', unit: 'W', deadband: 1, minIntervalMs: 30000, quantity: 'power' },
    'energy': { kind: 'counter', unit: 'kWh', deadband: 0.01, minIntervalMs: 60000, quantity: 'energy' },
    'voltage': { kind: 'gauge', unit: 'V', deadband: 1, minIntervalMs: 30000, quantity: 'voltage' },
    'current': { kind: 'gauge', unit: 'A', deadband: 0.05, minIntervalMs: 30000, quantity: 'current' },
    'apparentPower': { kind: 'gauge', unit: 'VA', deadband: 1, minIntervalMs: 30000, quantity: 'apparent-power' },
    'powerFactor': { kind: 'gauge', unit: 'ratio', deadband: 0.01, minIntervalMs: 60000, quantity: 'ratio' },
  },
  'presence': {
    'state': { kind: 'enum' },
  },
  'pressure-sensor': {
    'pressure': { kind: 'gauge', unit: 'hPa', deadband: 0.1, quantity: 'pressure' },
  },
  'running-state': {
    'running': { kind: 'boolean' },
  },
  'smoke': {
    'detected': { kind: 'boolean' },
  },
  'stream-params': {
    'main.bitrate': { group: 'bitrate', kind: 'gauge', unit: 'kbps', quantity: 'bitrate' },
    'main.framerate': { group: 'framerate', kind: 'gauge', unit: 'fps', quantity: 'rate' },
    'sub.bitrate': { group: 'bitrate', kind: 'gauge', unit: 'kbps', quantity: 'bitrate' },
    'sub.framerate': { group: 'framerate', kind: 'gauge', unit: 'fps', quantity: 'rate' },
  },
  'switch': {
    'on': { kind: 'boolean' },
  },
  'tamper': {
    'tampered': { kind: 'boolean' },
  },
  'temperature-sensor': {
    'temperature': { kind: 'gauge', unit: '°C', deadband: 0.1, quantity: 'temperature' },
  },
  'vacuum-control': {
    'state': { kind: 'enum', values: ['idle', 'cleaning', 'paused', 'returning', 'docked', 'drying', 'error'] },
    'batteryLevel': { kind: 'gauge', unit: '%', deadband: 2, quantity: 'percentage' },
  },
  'valve': {
    'position': { kind: 'gauge', unit: '%', minIntervalMs: 0, quantity: 'percentage' },
  },
  'vehicle': {
    'odometer': { kind: 'counter', unit: 'm', displayName: 'Distance driven', quantity: 'length' },
    'range': { kind: 'gauge', unit: 'm', deadband: 1000, displayName: 'Range', quantity: 'length' },
    'engineOn': { kind: 'boolean', displayName: 'Engine' },
    'auxBatteryLevel': { kind: 'gauge', unit: '%', deadband: 1, displayName: '12 V battery', quantity: 'percentage' },
    'auxBatteryVoltage': { kind: 'gauge', unit: 'V', deadband: 0.1, displayName: '12 V voltage', quantity: 'voltage' },
    'doors.frontLeft': { kind: 'boolean', displayName: 'Front left door' },
    'doors.frontRight': { kind: 'boolean', displayName: 'Front right door' },
    'doors.rearLeft': { kind: 'boolean', displayName: 'Rear left door' },
    'doors.rearRight': { kind: 'boolean', displayName: 'Rear right door' },
    'tyreWarnings.frontLeft': { kind: 'boolean', displayName: 'Front left tyre warning' },
    'tyreWarnings.frontRight': { kind: 'boolean', displayName: 'Front right tyre warning' },
    'tyreWarnings.rearLeft': { kind: 'boolean', displayName: 'Rear left tyre warning' },
    'tyreWarnings.rearRight': { kind: 'boolean', displayName: 'Rear right tyre warning' },
    'trunkOpen': { kind: 'boolean', displayName: 'Trunk' },
    'hoodOpen': { kind: 'boolean', displayName: 'Hood' },
  },
  'vibration': {
    'detected': { kind: 'boolean' },
  },
  'water-heater': {
    'away': { kind: 'boolean' },
    'currentTemp': { group: 'temperature', kind: 'gauge', unit: '°C', deadband: 0.5, quantity: 'temperature' },
    'targetTemp': { group: 'temperature', kind: 'gauge', unit: '°C', minIntervalMs: 0, quantity: 'temperature' },
  },
  'weather': {
    'temperature': { kind: 'gauge', unit: '°C', deadband: 0.2, quantity: 'temperature' },
    'humidity': { kind: 'gauge', unit: '%', deadband: 1, quantity: 'humidity' },
    'pressure': { kind: 'gauge', unit: 'hPa', deadband: 0.5, quantity: 'pressure' },
    'windSpeed': { kind: 'gauge', unit: 'm/s', deadband: 0.5, quantity: 'speed' },
  },
  'weather-station': {
    'temperature': { group: 'temperature', kind: 'gauge', unit: '°C', deadband: 0.1, quantity: 'temperature' },
    'humidity': { kind: 'gauge', unit: '%', deadband: 1, quantity: 'humidity' },
    'pressure': { kind: 'gauge', unit: 'hPa', deadband: 0.2, quantity: 'pressure' },
    'windSpeed': { group: 'wind-speed', kind: 'gauge', unit: 'm/s', deadband: 0.2, quantity: 'speed' },
    'windGust': { group: 'wind-speed', kind: 'gauge', unit: 'm/s', deadband: 0.2, quantity: 'speed' },
    'windBearing': { group: 'wind-bearing', kind: 'gauge', unit: '°', deadband: 5, rollup: 'none', quantity: 'angle' },
    'rainRate': { kind: 'gauge', unit: 'mm/h', deadband: 0.1, quantity: 'precipitation-rate' },
    'rainDaily': { kind: 'gauge', unit: 'mm', deadband: 0.1, quantity: 'precipitation' },
    'rainEvent': { kind: 'gauge', unit: 'mm', deadband: 0.1, quantity: 'precipitation' },
    'uv': { kind: 'gauge', unit: 'index', deadband: 0.1, quantity: 'index' },
    'solarRadiation': { kind: 'gauge', unit: 'W/m²', deadband: 5, quantity: 'irradiance' },
    'dewPoint': { group: 'temperature', kind: 'gauge', unit: '°C', deadband: 0.1, quantity: 'temperature' },
    'feelsLike': { group: 'temperature', kind: 'gauge', unit: '°C', deadband: 0.1, quantity: 'temperature' },
    'vpd': { kind: 'gauge', unit: 'kPa', deadband: 0.05, quantity: 'none' },
    'windGustMax': { group: 'wind-speed', kind: 'gauge', unit: 'm/s', deadband: 0.2, quantity: 'speed' },
    'windBearingAvg': { group: 'wind-bearing', kind: 'gauge', unit: '°', deadband: 5, rollup: 'none', quantity: 'angle' },
    'rain24h': { kind: 'gauge', unit: 'mm', deadband: 0.1, quantity: 'precipitation' },
    'rainWeekly': { kind: 'gauge', unit: 'mm', deadband: 0.1, quantity: 'precipitation' },
    'rainMonthly': { kind: 'gauge', unit: 'mm', deadband: 0.1, quantity: 'precipitation' },
    'rainYearly': { kind: 'gauge', unit: 'mm', deadband: 0.1, quantity: 'precipitation' },
    'illuminance': { kind: 'gauge', unit: 'lx', deadbandPct: 10, minIntervalMs: 60000, quantity: 'illuminance' },
    'windChill': { group: 'temperature', kind: 'gauge', unit: '°C', deadband: 0.1, quantity: 'temperature' },
    'heatIndex': { group: 'temperature', kind: 'gauge', unit: '°C', deadband: 0.1, quantity: 'temperature' },
    'blackGlobe': { group: 'heat-stress', kind: 'gauge', unit: '°C', deadband: 0.1, quantity: 'temperature' },
    'wbgt': { group: 'heat-stress', kind: 'gauge', unit: '°C', deadband: 0.1, quantity: 'temperature' },
    'rainHourly': { kind: 'gauge', unit: 'mm', deadband: 0.1, quantity: 'precipitation' },
    'rainTotal': { kind: 'counter', unit: 'mm', deadband: 0.1, quantity: 'precipitation' },
  },
  'workload': {
    'resources.temperature': { kind: 'gauge', unit: '°C', deadband: 0.5, displayName: 'Temperature', quantity: 'temperature' },
    'state': { kind: 'enum', values: ['running', 'paused', 'stopped', 'starting', 'stopping', 'crashed'] },
    'resources.cpuPercent': { kind: 'gauge', unit: '%', deadband: 2, displayName: 'CPU', quantity: 'percentage' },
    'resources.memoryUsedBytes': { kind: 'gauge', unit: 'bytes', displayName: 'Memory used', quantity: 'information' },
    'resources.memoryPercent': { kind: 'gauge', unit: '%', deadband: 2, displayName: 'Memory', quantity: 'percentage' },
    'resources.netRxKbps': { group: 'network', kind: 'gauge', unit: 'kbps', displayName: 'Network received', quantity: 'bitrate' },
    'resources.netTxKbps': { group: 'network', kind: 'gauge', unit: 'kbps', displayName: 'Network sent', quantity: 'bitrate' },
  },
}

/**
 * Keyed-array series (D917), projected from every `history.items` block:
 * 1 caps (3 item fields). The item key is the series SCOPE;
 * the series key is `cap:<capName>.<path>[].<field>`.
 */
export const HISTORY_ITEM_CATALOG: Readonly<Record<string, CapabilityHistoryItems>> = {
  'consumables': {
    path: 'items',
    key: 'key',
    label: 'label',
    fields: {
      'level': { kind: 'gauge', unit: '%', deadband: 2, displayName: 'Level' },
      'status': { kind: 'enum', displayName: 'Status', values: ['ok', 'low', 'empty', 'full', 'replace'] },
      'remaining.value': { kind: 'gauge', deadband: 1, rollup: 'none', displayName: 'Remaining' },
    },
  },
}

/**
 * The series a device card trends, per cap (`history.primary` + `history.priority`):
 * 8 caps. The card shows the primary of the enabled cap with the highest priority.
 */
export const HISTORY_PRIMARY: Readonly<Record<string, CapabilityHistoryPrimary>> = {
  'climate-control': { field: 'currentTemp', priority: 70 },
  'energy-system': { field: 'house.powerW', priority: 50 },
  'humidity-sensor': { field: 'humidity', priority: 90 },
  'power-meter': { field: 'power', priority: 80 },
  'temperature-sensor': { field: 'temperature', priority: 100 },
  'vehicle': { field: 'range', priority: 30 },
  'weather-station': { field: 'temperature', priority: 60 },
  'workload': { field: 'resources.cpuPercent', priority: 40 },
}

/** Caps that declared `history: 'none'`, sorted. */
export const HISTORY_NONE_CAPS: readonly string[] = [
  'audio-metrics',
  'automation-control',
  'camera-streams',
  'color',
  'control',
  'day-night',
  'doorbell',
  'error',
  'event-emitter',
  'feature-probe',
  'group-active',
  'group-commands',
  'group-status',
  'image',
  'image-settings',
  'ir-transmitter',
  'lock-credentials',
  'motion-trigger',
  'motion-zones',
  'native-object-detection',
  'notifier',
  'power-source',
  'privacy-mask',
  'ptz-autotrack',
  'pump-cycle',
  'recording-onboard',
  'recording-signal',
  'scene-monitor',
  'script-runner',
  'siren',
  'stream-catalog',
  'stream-signals',
  'timed-run',
  'update',
  'zone-analytics',
  'zone-rules',
  'zones',
]

/** The series specs of `capName`; empty for a `'none'` cap or an unknown one. */
export function historyFieldsFor(capName: string): Readonly<Record<string, CapabilityHistoryField>> {
  return HISTORY_CATALOG[capName] ?? {}
}
