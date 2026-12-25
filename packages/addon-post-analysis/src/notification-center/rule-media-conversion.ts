/**
 * The one-time conversion of a stored rule's picture choice (planning#1553, D1249).
 *
 * A rule saved before D1249 can hold, under `media`:
 *
 * | Stored | Becomes |
 * | --- | --- |
 * | `image: 'scene-boxes'` | `image: 'clean'` |
 * | `showTriggerZone`, `showSubjectPath` | removed |
 * | the pre-D897 triple (`attach`, `frame`, `zoneCrop`) beside an `image` | removed |
 * | the triple and no `image`, on a kind that carries a picture | the `image` it meant, triple removed |
 * | the triple and no `image`, on any other kind | removed, `image` stays absent |
 * | nothing of the above (an absent `image` included) | untouched |
 *
 * An absent choice is never filled in: the engine's default is not something the operator chose.
 *
 * {@link NcRuleStore} uses the same function twice: on every load, so the rule in memory is right
 * before the row is converted, and once at boot, to write the difference back. The write is a merge
 * patch of `media` alone, so no other stored field, retired ones included, can change.
 */
import {
  type NcMediaImage,
  type NcRuleKind,
  type NcRuleSectionSubject,
  resolveNcMediaImage,
  ruleKindOf,
  ruleKindSpec,
} from '@dominevo/types'

const RETIRED_MEDIA_KEYS = [
  'showTriggerZone',
  'showSubjectPath',
  'attach',
  'frame',
  'zoneCrop',
] as const

/** A merge patch (RFC 7396) of a stored `media`: `null` removes the key. */
export interface NcStoredMediaPatch {
  readonly image?: NcMediaImage
  readonly [retired: string]: NcMediaImage | null | undefined
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** What the pre-D897 triple showed, in today's modes: its boxed scene is the clean one. */
function imageOfTriple(media: Readonly<Record<string, unknown>>, kind: NcRuleKind): NcMediaImage {
  // A sensor rule's triple was never read: one plain scene always shipped.
  if (kind === 'sensor') return 'clean'
  if (media['attach'] === 'none') return 'none'
  if (media['zoneCrop'] === true) return 'clean'
  if (media['frame'] === 'full' || media['frame'] === 'boxed') return 'clean'
  if (media['frame'] !== 'cropped' && media['attach'] === 'keyFrame') return 'clean'
  return resolveNcMediaImage({ image: 'crop' }, kind)
}

/** The patch that brings a RAW stored `media` to today's shape, or null when it already is. */
export function storedMediaPatch(
  media: unknown,
  subject: NcRuleSectionSubject,
): NcStoredMediaPatch | null {
  if (!isRecord(media)) return null
  const retired = RETIRED_MEDIA_KEYS.filter((key) => key in media)
  const boxed = media['image'] === 'scene-boxes'
  if (retired.length === 0 && !boxed) return null
  const kind = ruleKindOf(subject)
  const triple = 'attach' in media || 'frame' in media || 'zoneCrop' in media
  const image = boxed
    ? 'clean'
    : media['image'] === undefined && triple && ruleKindSpec(kind).carriesMedia
      ? imageOfTriple(media, kind)
      : undefined
  return {
    ...Object.fromEntries(retired.map((key) => [key, null])),
    ...(image === undefined ? {} : { image }),
  }
}
