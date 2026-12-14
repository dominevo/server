/**
 * Which addon logo addresses can exist: only an addon whose manifest declares an icon ASSET gets one,
 * a bare provider name resolves to its `provider-` addon only when that addon is known, and nothing
 * is ever built from an id alone.
 */
import { describe, expect, it } from 'vitest'
import {
  SVG_MEDIA_TYPE,
  addonAssetPath,
  addonIconAssetOf,
  addonIconMediaType,
  addonIconRef,
  isAddonIconAssetPath,
  parseAddonIconMap,
  resolveAddonIcon,
} from '../shared/addon-icons-model.js'

const RAW_ADDONS = [
  { manifest: { id: 'provider-reolink', icon: 'assets/icon.svg' } },
  { manifest: { id: 'core-blocks', icon: 'boxes' } },
  {
    manifest: { id: 'auth-oidc', icon: 'assets/icon.svg' },
    declaration: { icon: 'assets/oidc/icon.svg' },
  },
  { manifest: { id: 'terminal' } },
  { manifest: { icon: 'assets/icon.png' } },
  { manifest: { id: 'escape', icon: '../secret.png' } },
]

describe('isAddonIconAssetPath', () => {
  it('accepts an image file path and refuses a glyph name, a traversal and a non-string', () => {
    expect(isAddonIconAssetPath('assets/icon.svg')).toBe(true)
    expect(isAddonIconAssetPath('assets/logo.PNG')).toBe(true)
    expect(isAddonIconAssetPath('gauge')).toBe(false)
    expect(isAddonIconAssetPath('../icon.svg')).toBe(false)
    expect(isAddonIconAssetPath(undefined)).toBe(false)
  })
})

describe('addonIconAssetOf', () => {
  it('prefers the declaration over the manifest, and is null without an asset', () => {
    expect(addonIconAssetOf(RAW_ADDONS[2])).toBe('assets/oidc/icon.svg')
    expect(addonIconAssetOf(RAW_ADDONS[0])).toBe('assets/icon.svg')
    expect(addonIconAssetOf(RAW_ADDONS[1])).toBeNull()
    expect(addonIconAssetOf(RAW_ADDONS[3])).toBeNull()
    expect(addonIconAssetOf(null)).toBeNull()
  })
})

describe('parseAddonIconMap', () => {
  it('keeps only the addons that have an id and declare an icon asset', () => {
    const icons = parseAddonIconMap(RAW_ADDONS)
    expect(icons === null ? null : [...icons]).toEqual([
      ['provider-reolink', 'assets/icon.svg'],
      ['auth-oidc', 'assets/oidc/icon.svg'],
    ])
  })

  it('an answer that is not a list is malformed, never an empty map', () => {
    expect(parseAddonIconMap({})).toBeNull()
    expect(parseAddonIconMap(undefined)).toBeNull()
  })
})

describe('resolveAddonIcon', () => {
  const icons = parseAddonIconMap(RAW_ADDONS) ?? new Map<string, string>()

  it('resolves a declared addon id to its asset on the hub', () => {
    expect(resolveAddonIcon(icons, 'provider-reolink')).toEqual({
      path: '/api/addon-assets/provider-reolink/assets/icon.svg',
      mediaType: 'image/svg+xml',
    })
  })

  it('resolves a bare provider name to its provider addon, only when that addon is known', () => {
    expect(resolveAddonIcon(icons, 'reolink')?.path).toBe(
      '/api/addon-assets/provider-reolink/assets/icon.svg',
    )
    expect(resolveAddonIcon(icons, 'hikvision')).toBeNull()
  })

  it('never guesses an address for an addon that declares no icon asset', () => {
    expect(resolveAddonIcon(icons, 'core-blocks')).toBeNull()
    expect(resolveAddonIcon(icons, 'terminal')).toBeNull()
    expect(resolveAddonIcon(icons, 'provider-unknown')).toBeNull()
    expect(resolveAddonIcon(icons, null)).toBeNull()
    expect(resolveAddonIcon(icons, '')).toBeNull()
  })
})

describe('addonAssetPath', () => {
  it('encodes the id and each segment and keeps the slashes', () => {
    expect(addonAssetPath('a b', 'assets/my icon.svg')).toBe(
      '/api/addon-assets/a%20b/assets/my%20icon.svg',
    )
  })
})

describe('addonIconMediaType', () => {
  it('names an SVG asset, whatever the case of its extension', () => {
    expect(addonIconMediaType('assets/icon.svg')).toBe(SVG_MEDIA_TYPE)
    expect(addonIconMediaType('assets/Logo.SVG')).toBe(SVG_MEDIA_TYPE)
  })

  it('leaves a raster asset to the host default', () => {
    for (const asset of ['assets/icon.png', 'assets/icon.jpg', 'assets/icon.jpeg', 'a/icon.webp'])
      expect([asset, addonIconMediaType(asset)]).toEqual([asset, null])
  })

  it('decides from the extension alone, not from "svg" elsewhere in the path', () => {
    expect(addonIconMediaType('assets/svg/icon.png')).toBeNull()
    expect(addonIconMediaType('assets/icon.svg.png')).toBeNull()
  })
})

describe('addonIconRef', () => {
  it('is the hub address of the asset with the media type its extension declares', () => {
    expect(addonIconRef('a b', 'assets/my icon.svg')).toEqual({
      path: '/api/addon-assets/a%20b/assets/my%20icon.svg',
      mediaType: SVG_MEDIA_TYPE,
    })
    expect(addonIconRef('terminal', 'assets/icon.png')).toEqual({
      path: '/api/addon-assets/terminal/assets/icon.png',
      mediaType: null,
    })
  })
})
