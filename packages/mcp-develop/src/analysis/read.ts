/** Small shared helpers: a failed read is a reason, never a zero (D393). */

import { parseWire } from '@dominevo/develop'
import { z } from 'zod'
import type { ReadHub } from './read-hub.js'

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

export async function readParsed<S extends z.ZodType>(
  hub: ReadHub,
  path: string,
  input: unknown,
  schema: S,
): Promise<z.infer<S>> {
  return parseWire(schema, await hub.query(path, input), path)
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

const DeviceSearchSchema = z.looseObject({
  items: z.array(z.looseObject({ id: z.number(), name: z.string() })),
})

export interface ResolvedCamera {
  readonly deviceId: number
  readonly name: string | null
}

/** A numeric id, or a camera name resolved through `deviceManager.search` (exact match wins). */
export async function resolveCamera(
  hub: ReadHub,
  camera: number | string,
): Promise<ResolvedCamera> {
  if (typeof camera === 'number') return { deviceId: camera, name: null }
  if (/^\d+$/.test(camera.trim())) return { deviceId: Number(camera.trim()), name: null }
  const found = await readParsed(
    hub,
    'deviceManager.search',
    { text: camera, filters: { types: ['camera'] }, limit: 20 },
    DeviceSearchSchema,
  )
  const wanted = camera.trim().toLowerCase()
  const exact = found.items.filter((i) => i.name.toLowerCase() === wanted)
  const pool = exact.length > 0 ? exact : found.items
  const only = pool[0]
  if (pool.length === 1 && only !== undefined) return { deviceId: only.id, name: only.name }
  if (pool.length === 0) throw new Error(`no camera matches "${camera}"`)
  const list = pool.map((i) => `${i.id} "${i.name}"`).join(', ')
  throw new Error(`"${camera}" matches ${pool.length} devices (${list}); pass the id`)
}
