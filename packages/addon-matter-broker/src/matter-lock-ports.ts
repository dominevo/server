/**
 * What a lock endpoint needs from the ADDON, not from its device context: the addon's
 * per-device store and the household accounts' display names. A device is built from its
 * persisted row, long after nobody can hand it a constructor argument, so the addon binds the
 * ports once and the endpoint reads them here (the same shape as `matterCommands`).
 */
export interface MatterLockPortSet {
  readonly readStore: (deviceId: number) => Promise<Readonly<Record<string, unknown>>>
  readonly writeStore: (deviceId: number, patch: Record<string, unknown>) => Promise<void>
  /** Account id → the name it is shown with. REJECTS when the accounts cannot be read. */
  readonly accountNames: () => Promise<ReadonlyMap<string, string>>
}

class MatterLockPorts {
  private bound: MatterLockPortSet | null = null

  bind(ports: MatterLockPortSet): void {
    this.bound = ports
  }

  clear(): void {
    this.bound = null
  }

  /** `null` until the addon bound them. */
  current(): MatterLockPortSet | null {
    return this.bound
  }
}

export const matterLockPorts = new MatterLockPorts()
