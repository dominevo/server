/**
 * use-addon-logos — the logo of an addon as a row thumbnail: one read of `addons.list` (the query the
 * System section shares), the declared icon assets out of it, and the image request the kit row draws
 * (an SVG named as one, so the host draws it on a phone too).
 * Until the list answered, and for an addon that declares no icon, the thumbnail is the glyph alone:
 * no address is ever built from an id on a guess.
 */
import { useCallback } from 'react'
import { useAuthHeaders, useHubUrl, type DataListThumbnail } from '@dominevo/viewer-kit'
import {
  NO_ADDON_ICONS,
  parseAddonIconMap,
  resolveAddonIcon,
  type AddonIconRef,
} from './addon-icons-model.js'
import { useAdminRead } from './admin-read.js'
import { known } from './read-model.js'

const ICONS_STALE_MS = 300_000

/** The thumbnail of one addon logo over a glyph; `null` is the glyph alone. */
export type AssetThumbnailFor = (icon: AddonIconRef | null, glyph: string) => DataListThumbnail

/** The image request of a hub asset: its address on this hub and the headers it is asked with. */
export function useAssetThumbnail(): AssetThumbnailFor {
  const hubUrl = useHubUrl()
  const authHeaders = useAuthHeaders()
  return useCallback(
    (icon, glyph) => {
      if (icon === null) return { glyph }
      const uri = hubUrl(icon.path)
      const headers = authHeaders(uri)
      return {
        uri,
        glyph,
        ...(headers === undefined ? {} : { headers }),
        // An SVG is named: the host's native decoder draws it only when told (host API 6).
        ...(icon.mediaType === null ? {} : { mediaType: icon.mediaType }),
      }
    },
    [hubUrl, authHeaders],
  )
}

/** The thumbnail of the addon a hint names (an addon id or a bare provider name), over a glyph. */
export type AddonLogoFor = (hint: string | null | undefined, glyph: string) => DataListThumbnail

export function useAddonLogos(): AddonLogoFor {
  const read = useAdminRead('addons', 'list', undefined, parseAddonIconMap, {
    staleTimeMs: ICONS_STALE_MS,
  })
  const thumbnail = useAssetThumbnail()
  const icons = known(read.state) ?? NO_ADDON_ICONS
  return useCallback(
    (hint, glyph) => thumbnail(resolveAddonIcon(icons, hint), glyph),
    [icons, thumbnail],
  )
}
