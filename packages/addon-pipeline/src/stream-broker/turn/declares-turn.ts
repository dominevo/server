/** The addons of an `addons.list` answer whose manifest declares `turn-provider`. */

export interface ListedAddon {
  readonly manifest: {
    readonly id: string
    /** Each a capability name, or a declaration with one. */
    readonly capabilities?: readonly unknown[] | undefined
  }
}

const TURN_CAPABILITY = 'turn-provider'

const isTurn = (entry: unknown): boolean =>
  entry === TURN_CAPABILITY ||
  (typeof entry === 'object' && entry !== null && 'name' in entry && entry.name === TURN_CAPABILITY)

export function declaredTurnProviders(addons: readonly ListedAddon[]): readonly string[] {
  return addons
    .filter((addon) => addon.manifest.capabilities?.some(isTurn) === true)
    .map((addon) => addon.manifest.id)
}
