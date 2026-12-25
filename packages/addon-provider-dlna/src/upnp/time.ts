/** `H:MM:SS` with an optional fraction, in ms. `null` for `NOT_IMPLEMENTED` and anything else. */
export function parseUpnpTime(text: string): number | null {
  const parts = /^\+?(\d{1,5}):(\d{1,2}):(\d{1,2})(?:\.(\d+)(?:\/\d+)?)?$/.exec(text.trim())
  if (parts === null) return null
  const [, hours, minutes, seconds] = parts
  return (Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds)) * 1000
}

export function formatUpnpTime(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const two = (n: number): string => String(n).padStart(2, '0')
  return `${Math.floor(total / 3600)}:${two(Math.floor(total / 60) % 60)}:${two(total % 60)}`
}
