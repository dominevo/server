import type { MediaAccept } from '@dominevo/types'

/** Answers of a device about codecs, of each kind, that an open stream keeps: the newest. */
const ANSWERS_KEPT_MAX = 64

/** The newest answers, the ones about a codec that was answered again taken out. */
export const heard = (before: MediaAccept, { yes, no }: MediaAccept): MediaAccept => {
  const again = new Set([...yes, ...no].map((codec) => codec.toLowerCase()))
  const kept = (now: readonly string[], older: readonly string[]): string[] =>
    [...now, ...older.filter((codec) => !again.has(codec.toLowerCase()))].slice(0, ANSWERS_KEPT_MAX)
  return { yes: kept(yes, before.yes), no: kept(no, before.no) }
}
