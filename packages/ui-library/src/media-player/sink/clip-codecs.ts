/**
 * The codecs that cameras record in, as the hub spells them: it compares whole strings. A clip is asked
 * for with all of these that the device can play, because each further question is another call to its
 * camera. The most usual ones come first: the hub reads no more than `ACCEPT_MAX`.
 */

/** Of `MediaAccept`, for each list. */
export const ACCEPT_MAX = 32

const h264 = (profile: string, levels: readonly string[]): readonly string[] =>
  levels.map((level) => `avc1.${profile}${level}`)

/** With the flags of a progressive picture, and with those an encoder in software sets. */
const h265 = (levels: readonly number[]): readonly string[] =>
  ['90', 'B0'].flatMap((flags) => levels.map((level) => `hvc1.1.6.L${String(level)}.${flags}`))

export const CLIP_CODECS: readonly string[] = [
  // High, from level 3 to 5.2.
  ...h264('6400', ['1e', '1f', '28', '29', '2a', '32', '33', '34']),
  // Main, from level 3.1 to 5.1.
  ...h265([93, 120, 123, 150, 153]),
  ...h264('4d00', ['1e', '1f', '28', '32', '33']),
  ...h264('4d40', ['1f', '28']),
  ...h264('42e0', ['1e', '1f', '28']),
  ...h264('42c0', ['1f']),
  ...h264('4200', ['1e', '1f', '28']),
]
