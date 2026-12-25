/**
 * The device adds running now, per addon. An add may take a device away again only when no other
 * add of the same addon ran at the same time: a device that is newer than the start of one add may
 * have been made by the other, and the addon answers both with the same device (D1256).
 */
export interface OpenAdd {
  /** No other add of the addon has run since this one started. */
  readonly alone: () => boolean
  readonly close: () => void
}

interface Entry {
  overlapped: boolean
}

export class OpenAdds {
  private readonly byAddon = new Map<string, Set<Entry>>()

  /** An add of the addon runs now: its device may not carry its integration yet. */
  isOpen(addonId: string): boolean {
    return this.byAddon.has(addonId)
  }

  open(addonId: string): OpenAdd {
    const running = this.byAddon.get(addonId) ?? new Set<Entry>()
    const entry: Entry = { overlapped: running.size > 0 }
    for (const other of running) other.overlapped = true
    running.add(entry)
    this.byAddon.set(addonId, running)
    return {
      alone: () => !entry.overlapped,
      close: () => {
        running.delete(entry)
        if (running.size === 0) this.byAddon.delete(addonId)
      },
    }
  }
}
