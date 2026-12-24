const ID_LENGTH = 12
const ID_RADIX = 36

/** For a page, a section or a widget. `crypto.randomUUID` is missing on a hub opened over plain http. */
export function newId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(ID_LENGTH))
  return Array.from(bytes, (byte) => (byte % ID_RADIX).toString(ID_RADIX)).join('')
}
