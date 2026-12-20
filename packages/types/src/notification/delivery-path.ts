/**
 * A delivery id as ONE path segment of the phone's notification extension (planning#1401).
 *
 * The extension fetches `media/<id>/still`, `live/<camera>/<id>`, `controls/<camera>/<id>` and
 * `push/delivery/<id>` and refuses a segment holding anything outside `A-Za-z0-9-_.~:@` (a `+`
 * from an event label, a `/`, a space, a `%`) and a path over 256 characters, counted as handed
 * over, not as percent-encoded. A character outside the set, and `~` itself, is written `~` + the
 * hex of each UTF-8 byte; a plain id is unchanged. A spelling longer than
 * {@link PATH_SEGMENT_MAX} is replaced by {@link deliveryAlias}, which the holder of the ids
 * resolves by scanning them (no escape spells `~h`, `h` is not hex).
 *
 * Pure and browser-safe on purpose: the hub's addons and its personal-devices builtin share it.
 */

const PATH_SAFE = /^[A-Za-z0-9\-_.:@]$/
const encoder = new TextEncoder()
const decoder = new TextDecoder()

/** `controls/<camera>/<segment>` is the longest path; this keeps it under the extension's 256. */
export const PATH_SEGMENT_MAX = 200

/** `~h` + 32 hex of a 128-bit hash of the id: stable, 34 characters. */
export function deliveryAlias(deliveryId: string): string {
  let h1 = 1779033703
  let h2 = 3144134277
  let h3 = 1013904242
  let h4 = 2773480762
  for (const byte of encoder.encode(deliveryId)) {
    h1 = h2 ^ Math.imul(h1 ^ byte, 597399067)
    h2 = h3 ^ Math.imul(h2 ^ byte, 2869860233)
    h3 = h4 ^ Math.imul(h3 ^ byte, 951274213)
    h4 = h1 ^ Math.imul(h4 ^ byte, 2716044179)
  }
  h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067)
  h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233)
  h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213)
  h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179)
  const hex = (n: number): string => (n >>> 0).toString(16).padStart(8, '0')
  return `~h${hex(h1 ^ h2 ^ h3 ^ h4)}${hex(h2 ^ h1)}${hex(h3 ^ h1)}${hex(h4 ^ h1)}`
}

function spellSegment(deliveryId: string): string {
  let out = ''
  for (const ch of deliveryId) {
    if (PATH_SAFE.test(ch)) {
      out += ch
      continue
    }
    for (const byte of encoder.encode(ch)) {
      out += `~${byte.toString(16).toUpperCase().padStart(2, '0')}`
    }
  }
  return out
}

export function deliveryPathSegment(deliveryId: string): string {
  const spelled = spellSegment(deliveryId)
  return spelled.length <= PATH_SEGMENT_MAX ? spelled : deliveryAlias(deliveryId)
}

/** The id a spelled segment names; an alias (or a segment with no escape) is returned as is. */
export function deliveryIdOfSegment(segment: string): string {
  if (segment.startsWith('~h') || !segment.includes('~')) return segment
  const bytes: number[] = []
  for (let i = 0; i < segment.length; i += 1) {
    const hex = segment[i] === '~' ? segment.slice(i + 1, i + 3) : ''
    if (/^[0-9A-Fa-f]{2}$/.test(hex)) {
      bytes.push(Number.parseInt(hex, 16))
      i += 2
    } else {
      bytes.push(...encoder.encode(segment[i] ?? ''))
    }
  }
  return decoder.decode(new Uint8Array(bytes))
}
