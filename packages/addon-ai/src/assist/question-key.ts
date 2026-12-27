/**
 * The name of a question between the Chat app and the hub: the app's own request goes through the
 * viewer, which gives it an id the app never sees, so both sides name the run by what was asked.
 * Shared by the app bundle and the hub half; it is a label, not a secret (FNV-1a, 32 bit).
 */
export function chatQuestionKey(text: string): string {
  let hash = 0x811c9dc5
  for (let at = 0; at < text.length; at += 1) {
    hash = Math.imul(hash ^ text.charCodeAt(at), 0x01000193)
  }
  return `${text.length.toString(36)}-${(hash >>> 0).toString(36)}`
}
