import { findAddonActionTarget, type AddonActionTarget } from '@dominevo/ui-library'

export { findAddonActionTarget }
export type { AddonActionTarget }

/** The slice of the tRPC client the dispatch needs. */
export interface AddonCustomClient {
  readonly addons: {
    readonly custom: {
      readonly mutate: (args: {
        addonId: string
        action: string
        input: unknown
      }) => Promise<unknown>
    }
  }
}

/** Run an addon action; a rejection reaches the caller (the button status line). */
export function dispatchAddonAction(
  client: AddonCustomClient,
  target: AddonActionTarget,
  input: unknown,
): Promise<unknown> {
  return client.addons.custom.mutate({
    addonId: target.addonId,
    action: target.action,
    input,
  })
}
