/**
 * The ONE way a stored core-block row is read back into a `CoreBlock`.
 *
 * `CompositionNewTargetSchema` keeps a strict device-type enum on the wire, so a
 * row an older build wrote with a type D1033 retired (`thermostat`) is rewritten
 * to its live type here, before the parse. The store's load and every core-blocks
 * migration read through it; a migration that parsed the raw row skipped such a
 * block as unreadable and left it unmigrated (planning#815).
 */
import { canonicalStoredBlockTarget, type CoreBlock, CoreBlockSchema } from '@dominevo/types'
import type { z } from 'zod'

export type StoredBlockParse =
  | { readonly success: true; readonly data: CoreBlock }
  | { readonly success: false; readonly error: z.ZodError }

export function parseStoredCoreBlock(raw: unknown): StoredBlockParse {
  return CoreBlockSchema.safeParse(canonicalStoredBlockTarget(raw))
}
