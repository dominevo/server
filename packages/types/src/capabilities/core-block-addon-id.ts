/** The addon id of a core block. Schema-free: the runner reads it (D28). */

/**
 * Prefix for a block's generated addon id AND its runner id — one addon, one
 * process, so the two are the same string (D2).
 *
 * It lives on the CONTRACT rather than beside the code that materialises the
 * package, because it is not an implementation detail: the operator surface
 * reads a block's logs by asking `logs.query` for `addonId = core-block-<id>`,
 * with no cap and no store of its own. Two copies of this string is one copy
 * too many — a drift would show as a logs pane that is simply always empty.
 */
export const CORE_BLOCK_ADDON_PREFIX = 'core-block-'

/** The addon/runner id a block's process runs under. */
export function coreBlockAddonId(blockId: string): string {
  return `${CORE_BLOCK_ADDON_PREFIX}${blockId}`
}

/** The block id behind a generated addon/runner id, or null when the id belongs
 *  to something else. The inverse of {@link coreBlockAddonId}. */
export function coreBlockIdFromAddonId(addonId: string): string | null {
  if (!addonId.startsWith(CORE_BLOCK_ADDON_PREFIX)) return null
  const rest = addonId.slice(CORE_BLOCK_ADDON_PREFIX.length)
  return rest.length > 0 ? rest : null
}
