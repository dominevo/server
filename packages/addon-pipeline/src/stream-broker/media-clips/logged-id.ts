import { CLIP_ID_LOGGED } from './limits.js'

export const loggedId = (clipId: string): string => clipId.slice(0, CLIP_ID_LOGGED)

/** What a line says, with the id of the clip cut wherever it stands: a page chose how long it is. */
export function withLoggedId(
  clipId: string,
  facts: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> {
  if (clipId.length <= CLIP_ID_LOGGED) return facts
  const short = loggedId(clipId)
  return Object.fromEntries(
    Object.entries(facts).map(([key, value]) => [
      key,
      typeof value === 'string' ? value.replaceAll(clipId, short) : value,
    ]),
  )
}
