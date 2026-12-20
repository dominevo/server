import type { MatterEndpointCap } from '../matter-cluster-mapping.js'

/** The cap set this device class knows how to register. */
export const KNOWN_CAPS: ReadonlySet<MatterEndpointCap> = new Set<MatterEndpointCap>([
  'switch',
  'brightness',
  'color',
  'lock-control',
  'cover',
  'climate-control',
  'power-meter',
  'contact',
  'motion',
  'temperature-sensor',
  'humidity-sensor',
  'pressure-sensor',
  'ambient-light-sensor',
  'battery',
  'button',
  'flood',
  'smoke',
  'carbon-monoxide',
  'air-quality-sensor',
  'valve',
  'event-emitter',
])

/** Which Dominevo cap a decoded attribute patch updates → the cap's slice name. */
export const CAP_SLICE_NAME: Readonly<Record<MatterEndpointCap, string>> = {
  switch: 'switch',
  brightness: 'brightness',
  color: 'color',
  'lock-control': 'lock-control',
  cover: 'cover',
  'climate-control': 'climate-control',
  'power-meter': 'power-meter',
  contact: 'contact',
  motion: 'motion',
  'temperature-sensor': 'temperature-sensor',
  'humidity-sensor': 'humidity-sensor',
  'pressure-sensor': 'pressure-sensor',
  'ambient-light-sensor': 'ambient-light-sensor',
  battery: 'battery',
  button: 'button',
  flood: 'flood',
  smoke: 'smoke',
  'carbon-monoxide': 'carbon-monoxide',
  'air-quality-sensor': 'air-quality-sensor',
  valve: 'valve',
  'event-emitter': 'event-emitter',
}

/** Type guard: is a persisted cap string one this device class can register? */
export function isKnownCap(cap: string): cap is MatterEndpointCap {
  return (KNOWN_CAPS as ReadonlySet<string>).has(cap)
}
