/** Small shared helpers of the hub-side analyses: a failed read is a reason, never a zero (D393). */

export type Read<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly reason: string }

export async function attempt<T>(run: () => Promise<T>): Promise<Read<T>> {
  try {
    return { ok: true, value: await run() }
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : String(err) }
  }
}

export const pct = (n: number, d: number): number | null =>
  d === 0 ? null : Math.round((1000 * n) / d) / 10

export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null
  const sorted = values.toSorted((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1
    ? (sorted[mid] ?? null)
    : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2
}

export const DAY_MS = 86_400_000

export interface ResolvedCamera {
  readonly deviceId: number
  readonly name: string | null
}

export interface CameraCandidate {
  readonly id: number
  readonly name: string
}

/** A numeric id, or a camera name resolved through a device search (exact match wins). */
export async function resolveCamera(
  search: (text: string) => Promise<readonly CameraCandidate[]>,
  camera: number | string,
): Promise<ResolvedCamera> {
  if (typeof camera === 'number') return { deviceId: camera, name: null }
  if (/^\d+$/.test(camera.trim())) return { deviceId: Number(camera.trim()), name: null }
  const found = await search(camera)
  const wanted = camera.trim().toLowerCase()
  const exact = found.filter((i) => i.name.toLowerCase() === wanted)
  const pool = exact.length > 0 ? exact : found
  const only = pool[0]
  if (pool.length === 1 && only !== undefined) return { deviceId: only.id, name: only.name }
  if (pool.length === 0) throw new Error(`no camera matches "${camera}"`)
  const list = pool.map((i) => `${i.id} "${i.name}"`).join(', ')
  throw new Error(`"${camera}" matches ${pool.length} devices (${list}); pass the id`)
}

/** A raw error message reduced to a code the caller may see; the message itself is never returned. */
export function failureCodeOf(reason: string): 'timeout' | 'unavailable' | 'failed' {
  if (/time(d)?[ -]?out|ETIMEDOUT|deadline/i.test(reason)) return 'timeout'
  if (
    /unavailable|not available|no provider|offline|ECONNREFUSED|ECONNRESET|not found/i.test(reason)
  )
    return 'unavailable'
  return 'failed'
}
