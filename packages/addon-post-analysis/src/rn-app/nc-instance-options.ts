/**
 * nc-instance-options — the pure half of an `instance-select`: which instances of a function cap a notifier
 * form may link. The hub shapes are read loosely (the hub owns them) and narrowed here; no React.
 */
import { z } from 'zod'

export const NcProviderRowsSchema = z.array(z.object({ addonId: z.string() }))
export const NcInstanceDescriptionSchema = z.object({
  kinds: z
    .array(
      z.object({
        id: z.string(),
        functionCap: z.string().optional(),
        brokerKind: z.string().optional(),
      }),
    )
    .optional(),
})
export const NcInstanceRowsSchema = z.array(
  z.object({
    id: z.string(),
    name: z.string().optional(),
    kind: z.string().optional(),
    configured: z.boolean().optional(),
    enabled: z.boolean().optional(),
    status: z.object({ state: z.string().optional() }).optional(),
  }),
)

export interface NcInstanceOption {
  readonly id: string
  readonly name: string
}

type Row = z.infer<typeof NcInstanceRowsSchema>[number]

/** Switched on, configured and not failing; the chosen one is always kept by the caller. */
function isUsable(row: Row): boolean {
  return (
    row.enabled !== false &&
    row.configured !== false &&
    row.status?.state !== 'off' &&
    row.status?.state !== 'error'
  )
}

/** The usable instances of one provider whose kind serves `functionCap` (narrowed to `kind`). */
export function instanceOptionsFrom(
  description: z.infer<typeof NcInstanceDescriptionSchema>,
  rows: readonly Row[],
  functionCap: string,
  kind: string | undefined,
): readonly NcInstanceOption[] {
  const kinds = description.kinds ?? []
  const out: NcInstanceOption[] = []
  for (const row of rows) {
    const own = kinds.find((k) => k.id === row.kind)
    if (own === undefined || own.functionCap !== functionCap) continue
    if (kind !== undefined && (own.brokerKind ?? own.id) !== kind) continue
    if (isUsable(row)) out.push({ id: row.id, name: row.name ?? row.id })
  }
  return out
}
