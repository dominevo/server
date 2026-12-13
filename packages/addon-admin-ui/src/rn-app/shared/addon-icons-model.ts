/**
 * addon-icons-model — which addon logo addresses can EXIST, pure. A logo is offered only for an addon
 * whose manifest declares an `icon` ASSET path (`assets/icon.svg`); a bare word there (`gauge`) is a
 * glyph name of a page or a widget, not a file. Nothing is guessed from an id: an addon without a
 * declared asset gets `null`, and the caller draws its glyph without asking the hub for a file that is
 * not there. The same rule as the web Admin (`lib/addon-icons.ts`).
 */
import { isRecord, str, type Parser } from './parse.js'

/** `addonId → declared icon asset path`, for the addons that declare one. */
export type AddonIconMap = ReadonlyMap<string, string>

export const NO_ADDON_ICONS: AddonIconMap = new Map()

const ASSET_EXTENSIONS = /\.(svg|png|jpe?g|webp)$/i
const PROVIDER_PREFIX = 'provider-'
const ASSET_ROUTE = '/api/addon-assets'

export function isAddonIconAssetPath(icon: unknown): icon is string {
  return typeof icon === 'string' && ASSET_EXTENSIONS.test(icon) && !icon.includes('..')
}

/** The declared icon asset of one `addons.list` row, or `null`: the declaration's wins over the manifest's. */
export function addonIconAssetOf(row: unknown): string | null {
  if (!isRecord(row)) return null
  const declared = isRecord(row.declaration) ? row.declaration.icon : undefined
  const icon = declared ?? (isRecord(row.manifest) ? row.manifest.icon : undefined)
  return isAddonIconAssetPath(icon) ? icon : null
}

/** `addons.list` → the icon map. A row without an id or an icon is skipped; not a list is `null`. */
export const parseAddonIconMap: Parser<AddonIconMap> = (raw) => {
  if (!Array.isArray(raw)) return null
  const entries: [string, string][] = []
  for (const row of raw) {
    const id = isRecord(row) && isRecord(row.manifest) ? str(row.manifest.id) : null
    const icon = addonIconAssetOf(row)
    if (id !== null && id !== '' && icon !== null) entries.push([id, icon])
  }
  return new Map(entries)
}

/** The hub path of an addon asset: the id and every path segment encoded, the slashes kept. */
export function addonAssetPath(addonId: string, asset: string): string {
  const path = asset.split('/').map(encodeURIComponent).join('/')
  return `${ASSET_ROUTE}/${encodeURIComponent(addonId)}/${path}`
}

/**
 * The hub path of the logo a hint names, or `null` when no declared icon matches. The hint is an addon
 * id; a bare provider name (`reolink`) also resolves to its `provider-<name>` addon, but only when that
 * addon is known and declares an icon.
 */
export function resolveAddonIconPath(
  icons: AddonIconMap,
  hint: string | null | undefined,
): string | null {
  if (hint === null || hint === undefined || hint === '') return null
  const candidates = hint.startsWith(PROVIDER_PREFIX) ? [hint] : [hint, `${PROVIDER_PREFIX}${hint}`]
  for (const id of candidates) {
    const icon = icons.get(id)
    if (icon !== undefined) return addonAssetPath(id, icon)
  }
  return null
}
