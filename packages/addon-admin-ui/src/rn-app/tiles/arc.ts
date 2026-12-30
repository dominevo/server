/** The open ring of a thermostat tile: 240 degrees, open at the bottom. Pure. */
const START_DEG = 150
const SWEEP_DEG = 240

const pointAt = (part: number, center: number, radius: number): string => {
  const angle = ((START_DEG + part * SWEEP_DEG) * Math.PI) / 180
  const x = center + radius * Math.cos(angle)
  const y = center + radius * Math.sin(angle)
  return `${x.toFixed(2)} ${y.toFixed(2)}`
}

/** The path from the start of the ring to `part` of it; `null` = there is no length to draw. */
export function arcTo(part: number, center: number, radius: number): string | null {
  const to = Math.min(1, Math.max(0, part))
  if (to <= 0) return null
  const large = to * SWEEP_DEG > 180 ? 1 : 0
  return `M ${pointAt(0, center, radius)} A ${radius} ${radius} 0 ${large} 1 ${pointAt(to, center, radius)}`
}
