/**
 * The app's `dominevo-media-device` for specs: a screen whose level a spec reads, and audio outputs
 * a spec makes appear.
 */
type OutputChange = { readonly connected: boolean; readonly kind: 'wired' | 'bluetooth' | 'other' }

export const mediaDevice = {
  /** The screen's own level. */
  level: 0.5,
  writes: [] as number[],
  restores: 0,
  listeners: new Set<(change: OutputChange) => void>(),
  /** An audio output appears. */
  connect(kind: OutputChange['kind'] = 'bluetooth'): void {
    for (const listener of this.listeners) listener({ connected: true, kind })
  },
  /** An audio output goes away. */
  disconnect(kind: OutputChange['kind'] = 'bluetooth'): void {
    for (const listener of this.listeners) listener({ connected: false, kind })
  },
  reset(): void {
    this.level = 0.5
    this.writes = []
    this.restores = 0
  },
}

export async function getBrightness(): Promise<number> {
  return mediaDevice.level
}
export async function setBrightness(value: number): Promise<void> {
  mediaDevice.writes.push(value)
}
export async function restoreBrightness(): Promise<void> {
  mediaDevice.restores += 1
}
export function addOutputListener(listener: (change: OutputChange) => void): {
  readonly remove: () => void
} {
  mediaDevice.listeners.add(listener)
  return { remove: () => void mediaDevice.listeners.delete(listener) }
}
