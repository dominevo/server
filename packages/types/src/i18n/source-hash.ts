/**
 * The fingerprint of an English catalog text (D1112), recorded next to every
 * translation (`i18n/<ns>/sources/<lang>.json`) so a translation of an English
 * text that has since changed is detected, and not served.
 *
 * FNV-1a, 32 bits, over the UTF-8 bytes, as 8 lower-case hex characters. It runs
 * synchronously in a browser and in Node alike; this is change detection, not
 * security.
 */
const FNV_OFFSET = 0x811c9dc5
const FNV_PRIME = 0x01000193

export function sourceHash(en: string): string {
  let hash = FNV_OFFSET
  for (const byte of new TextEncoder().encode(en)) {
    hash ^= byte
    hash = Math.imul(hash, FNV_PRIME)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}
