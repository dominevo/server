/**
 * Text written by somebody on YouTube (a title, a channel name) is untrusted. What the hub keeps,
 * shows and hands on has no control characters, no bidirectional or other invisible format
 * characters and no line breaks, so it cannot reorder what is shown around it or break a line of a log.
 */
const INVISIBLE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu

export const TITLE_MAX = 300

export function cleanText(text: string, max: number = TITLE_MAX): string {
  return text.replace(INVISIBLE, ' ').replace(/\s+/g, ' ').trim().slice(0, max)
}

/** Names Windows keeps for devices, with or without an extension. */
const DEVICE_NAME = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(\..*)?$/i
const FORBIDDEN_IN_A_NAME = /[\\/:*?"<>|\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u

/**
 * Whether `name` is one folder name on every file system a library lives on: no path, no reserved
 * device name, no control or bidirectional character, nothing a file system drops silently (a
 * leading or trailing space, a trailing dot).
 */
export function isFolderName(name: string): boolean {
  if (name.length === 0 || name.length > 120) return false
  if (name !== name.trim() || name.endsWith('.')) return false
  if (name === '.' || name === '..') return false
  if (FORBIDDEN_IN_A_NAME.test(name)) return false
  return !DEVICE_NAME.test(name)
}
