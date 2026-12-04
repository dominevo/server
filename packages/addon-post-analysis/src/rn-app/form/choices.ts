/** What the hub lists to choose from: `zones.listZones` / `faceGallery.listIdentities` rows as id + name. */
import { z } from 'zod'

export interface NcChoice {
  readonly id: string
  readonly name: string
}

const ChoiceRowsSchema = z.array(z.object({ id: z.string().min(1), name: z.string().optional() }))

/** `zones.listZones` / `faceGallery.listIdentities` rows as choices; a malformed answer yields none. */
export function choicesFrom(raw: unknown): readonly NcChoice[] {
  const parsed = ChoiceRowsSchema.safeParse(raw)
  if (!parsed.success) return []
  const seen = new Set<string>()
  const out: NcChoice[] = []
  for (const row of parsed.data) {
    if (seen.has(row.id)) continue
    seen.add(row.id)
    const name = row.name?.trim() ?? ''
    out.push({ id: row.id, name: name === '' ? row.id : name })
  }
  return out
}
