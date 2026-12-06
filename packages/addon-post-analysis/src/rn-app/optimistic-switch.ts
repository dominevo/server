/**
 * optimistic-switch — a row switch shown at once, pure. The person's value is held in an overlay keyed by row
 * until the SERVER's value, re-read after the write, agrees with it (`settleOverlay`); only a refusal puts the
 * old value back at once. Clearing on the write's own success instead made the switch flick back to the old
 * state for the moment before the reload landed.
 */
export type SwitchOverlay = Readonly<Record<string, boolean>>

/** What the switch shows: the person's value while it is held, the server's otherwise. */
export function switchShown(overlay: SwitchOverlay, key: string, server: boolean): boolean {
  return key in overlay ? overlay[key] === true : server
}

function without(overlay: SwitchOverlay, key: string): SwitchOverlay {
  return Object.fromEntries(Object.entries(overlay).filter(([k]) => k !== key))
}

/**
 * Drops every held value the server now agrees with, and any whose row is gone. Returns the SAME object when
 * nothing changed, so an effect that calls it does not loop.
 */
export function settleOverlay(
  overlay: SwitchOverlay,
  server: Readonly<Record<string, boolean>>,
): SwitchOverlay {
  const kept = Object.entries(overlay).filter(
    ([key, value]) => key in server && server[key] !== value,
  )
  return kept.length === Object.keys(overlay).length ? overlay : Object.fromEntries(kept)
}

export interface ToggleDeps {
  /** Replaces the overlay by a function of the held one. */
  readonly update: (change: (held: SwitchOverlay) => SwitchOverlay) => void
  /** The write itself; rejects when the hub refuses. */
  readonly apply: () => Promise<void>
  /** Re-reads the server's state. */
  readonly reload: () => void
  /** Tells the person the write was refused. */
  readonly refused: (err: unknown) => void
}

export async function toggleSwitch(key: string, value: boolean, deps: ToggleDeps): Promise<void> {
  deps.update((held) => ({ ...held, [key]: value }))
  try {
    await deps.apply()
  } catch (err) {
    deps.update((held) => without(held, key))
    deps.refused(err)
    return
  }
  deps.reload()
}
