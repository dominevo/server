import { randomUUID } from 'node:crypto'

/** The one durable string the secret lives in (an addon `state()` over a `secretStatePaths` key). */
export interface LinkSecretState {
  get(): Promise<string>
  set(value: string): Promise<void>
}

/** The state key; the addon lists it in `secretStatePaths` so it is kept in the keychain, not plaintext. */
export const LINK_SECRET_KEY = 'mediaLinkSecret'

/**
 * Mint the signing secret once and persist it, or answer `null` and sign nothing.
 *
 * `null` (never a fresh secret over an old one) when the store refuses the write (a stored secret the
 * keychain cannot serve right now reads as absent, and `BaseAddon` refuses a write over it: locked is
 * not empty) or when the value just written does not read back (the store is not answering), because a
 * second secret silently kills every link a client holds. Not cached on `null`, so the next call tries
 * again.
 */
export function createLinkSecret(
  state: LinkSecretState,
  warn: (message: string) => void,
): () => Promise<string | null> {
  let cached: string | null = null
  return async () => {
    if (cached !== null) return cached
    try {
      const stored = await state.get()
      if (stored !== '') {
        cached = stored
        return stored
      }
      const minted = randomUUID().replace(/-/g, '')
      await state.set(minted)
      if ((await state.get()) !== minted) {
        warn('media link secret did not persist: links are deferred')
        return null
      }
      cached = minted
      return minted
    } catch (err) {
      warn(
        `media link secret could not be established: ${err instanceof Error ? err.message : String(err)}`,
      )
      return null
    }
  }
}
