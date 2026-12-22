/** What the live region says while a row is moved; English by default, an app passes its own. */
export interface ReorderLabels {
  /** The handle's accessible name. */
  readonly handle: (name: string) => string
  /** The handle's tooltip: how to use it from the keyboard. */
  readonly hint: string
  readonly pickedUp: (name: string, position: number, total: number) => string
  readonly moved: (name: string, position: number, total: number) => string
  readonly dropped: (name: string, position: number, total: number) => string
  readonly cancelled: (name: string) => string
}

export const ENGLISH_REORDER_LABELS: ReorderLabels = {
  handle: (name) => `Reorder ${name}`,
  hint: 'Space picks up, the arrow keys move, Space drops, Escape cancels',
  pickedUp: (name, position, total) =>
    `${name} picked up, position ${String(position)} of ${String(total)}. Arrow keys move it, Space drops it, Escape cancels.`,
  moved: (name, position, total) =>
    `${name} moved to position ${String(position)} of ${String(total)}`,
  dropped: (name, position, total) =>
    `${name} dropped at position ${String(position)} of ${String(total)}`,
  cancelled: (name) => `${name} move cancelled`,
}
