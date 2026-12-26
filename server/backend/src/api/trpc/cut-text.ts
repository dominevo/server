/** Characters kept of a procedure path. A real one is far shorter; what is sent can be anything. */
export const MAX_PATH_CHARS = 128

/**
 * The first `chars` characters of `text`, as text of its own. A plain `slice` can keep
 * the whole string alive.
 */
export function cutText(text: string, chars: number): string {
  if (text.length <= chars) return text
  return Buffer.from(text.slice(0, chars), 'utf16le').toString('utf16le')
}

/** The path and the message of a failed call for the log. An unknown path is quoted in the message. */
export function loggedPathAndMessage(
  path: string | undefined,
  message: string,
): { readonly path: string; readonly message: string } {
  if (path === undefined) return { path: '?', message }
  if (path.length <= MAX_PATH_CHARS) return { path, message }
  const cut = `${cutText(path, MAX_PATH_CHARS)}~`
  return { path: cut, message: message.replaceAll(path, () => cut) }
}
