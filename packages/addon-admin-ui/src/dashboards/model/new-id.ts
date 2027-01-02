const ID_LENGTH = 12
const ID_RADIX = 36
const BYTE_VALUES = 256

/**
 * Twelve bytes from the engine's own source where it has one. A phone's engine has no `crypto`
 * global at all, and naming it bare is an error there, so it is asked of `globalThis`. An id only
 * has to differ from the others of one dashboard, it is no secret: `Math.random` does where
 * nothing better is offered.
 */
function randomBytes(): Uint8Array {
  const bytes = new Uint8Array(ID_LENGTH)
  const source: Partial<Pick<Crypto, 'getRandomValues'>> | undefined = globalThis.crypto
  if (typeof source?.getRandomValues === 'function') return source.getRandomValues(bytes)
  return bytes.map(() => Math.floor(Math.random() * BYTE_VALUES))
}

/** For a page, a section or a widget. `crypto.randomUUID` is missing on a hub opened over plain http. */
export function newId(): string {
  return Array.from(randomBytes(), (byte) => (byte % ID_RADIX).toString(ID_RADIX)).join('')
}
