/**
 * The owner's in-memory copy of its own `deviceBindings` record.
 *
 * `getBindings({ deviceId })` is the question every `(cap, device)` resolution
 * in the cluster starts with, and each one read device-manager's WHOLE
 * `addon-settings` key range through the settings door to pick one key out of
 * it: ~6 900 range queries and ~86 MB a minute on the live hub (settings door
 * census, 2026-11-29), for a record that changes when an operator toggles a
 * wrapper.
 *
 * Device-manager is that record's only writer (`writeBindingsStore`, under the
 * addon-store write lock), so the copy is refreshed BY the write, not by a
 * timer or an event — it is the owner remembering what it just stored, not a
 * second registry (D3, D224). Three rules keep it honest:
 *
 *  - **A failed read is never remembered** (D49, D393): it rejects, the next
 *    caller reaches the store again, and what was held stays held.
 *  - **A read that started before a write never overwrites it.** The write
 *    bumps a generation; a slower read still answers its own callers, but only
 *    a read of the current generation is kept.
 *  - **It expires.** A write that did not go through this process (a restore,
 *    a migration editing the row) is picked up within
 *    {@link BINDINGS_STORE_REVALIDATE_MS}; the read-modify-write paths never
 *    use the copy at all (`readBindingsStoreFresh`).
 */
import type { DeviceBindingsStore } from './device-meta-types.js'

/** How long a held record answers before the store is asked again. */
export const BINDINGS_STORE_REVALIDATE_MS = 60_000

/** A read of the persisted record; rejects when the store could not answer. */
export type LoadBindingsStore = () => Promise<DeviceBindingsStore>

export interface BindingsStoreMemo {
  /** The held record, or one `load` shared by every caller that arrives while it runs. */
  read(load: LoadBindingsStore): Promise<DeviceBindingsStore>
  /** The record this process just persisted (or just read under the write lock). */
  written(next: DeviceBindingsStore): void
  /** Forget the held record; the next read asks the store. */
  invalidate(): void
}

interface HeldBindingsStore {
  readonly value: DeviceBindingsStore
  readonly atMs: number
}

export function createBindingsStoreMemo(
  now: () => number = () => Date.now(),
  revalidateMs: number = BINDINGS_STORE_REVALIDATE_MS,
): BindingsStoreMemo {
  let held: HeldBindingsStore | null = null
  let inFlight: Promise<DeviceBindingsStore> | null = null
  let generation = 0

  return {
    read(load) {
      if (held !== null && now() - held.atMs < revalidateMs) return Promise.resolve(held.value)
      if (inFlight !== null) return inFlight
      const startedIn = generation
      const read: Promise<DeviceBindingsStore> = (async () => {
        const value = await load()
        if (generation === startedIn) held = { value, atMs: now() }
        return value
      })()
      // Settled either way, it stops being the read to join — unless a write
      // or a later read already replaced it.
      const settled = (): void => {
        if (inFlight === read) inFlight = null
      }
      read.then(settled, settled)
      inFlight = read
      return read
    },
    written(next) {
      generation += 1
      // Its own copy: the writer goes on editing the object it handed over.
      held = { value: structuredClone(next), atMs: now() }
      // A read started before this write must not be joined by a later caller.
      inFlight = null
    },
    invalidate() {
      generation += 1
      held = null
      inFlight = null
    },
  }
}
