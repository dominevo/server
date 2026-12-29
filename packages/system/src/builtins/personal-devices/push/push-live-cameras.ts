/**
 * The live views of a push (D1321): `att` holds one `LIVE_GRANT:<path>` entry per camera, the first
 * in the form every app reads, and `live` names their cameras in the same order.
 */

/** One live view, named; parallel to the `LIVE_GRANT` entries of `att`. */
export interface PushLiveEntry {
  /** The camera's name; absent when the hub had none. */
  readonly name?: string
}

/** The part of an attachment the names are read from. */
interface NamedAttachment {
  readonly mediaType: string
  readonly url?: string
  readonly name?: string
}

const LIVE_ENTRY = 'LIVE_GRANT:'
/** What the log names when the budget gives the second live view up. */
export const SECOND_LIVE = "second camera's live view"
/** A camera's name costs budget: past this the app shows enough of it. */
const NAME_MAX_CHARS = 60

/** The entries with only the first live view; the same list when there is no second. */
export function withFirstLiveOnly(att: readonly string[]): readonly string[] {
  const first = att.findIndex((item) => item.startsWith(LIVE_ENTRY))
  return att.filter((item, index) => index === first || !item.startsWith(LIVE_ENTRY))
}

/** The names of the live views `att` still holds; empty when none of them has one. */
function liveEntriesFor(
  attachments: readonly NamedAttachment[],
  att: readonly string[],
): readonly PushLiveEntry[] {
  const kept = att.filter((item) => item.startsWith(LIVE_ENTRY)).length
  const entries = attachments
    .filter((a) => a.mediaType === 'live-grant' && a.url !== undefined)
    .slice(0, kept)
    .map((a) => (a.name === undefined ? {} : { name: a.name.slice(0, NAME_MAX_CHARS) }))
  return entries.some((entry) => entry.name !== undefined) ? entries : []
}

/** The `live` field of the plaintext, when there is something to name. */
export function liveField(
  attachments: readonly NamedAttachment[],
  att: readonly string[],
): { readonly live?: readonly PushLiveEntry[] } {
  const live = liveEntriesFor(attachments, att)
  return live.length === 0 ? {} : { live }
}

/** The live entries: a page or an exchange link the phone opens, never media it downloads. */
export function isLiveEntry(item: string): boolean {
  return (
    item.startsWith('LIVE:') || item.startsWith('LIVE_GRANT:') || item.startsWith('CONTROLS_GRANT:')
  )
}

/** The entries with only the first `keep` media kept (the live entries all stay), in their order. */
export function keepFirstMedia(items: readonly string[], keep: number): string[] {
  let seen = 0
  return items.filter((item) => {
    if (isLiveEntry(item)) return true
    seen += 1
    return seen <= keep
  })
}
