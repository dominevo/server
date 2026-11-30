/**
 * The owner's in-memory copy of its own per-device config rows.
 *
 * Device-manager keeps each device's config in its own scope of the per-device
 * settings store (`device-manager:<deviceId>.<field>`). `getChildren`,
 * `getChildrenBatch` and a full-projection `listAll` read the configs they need
 * through `readDeviceStoreBatch`, and that read is the WHOLE scope whatever the
 * ids asked for (`kernel/device-settings-store.ts#readBatch`: one range read of
 * `device-manager:`, paged a thousand rows at a time, then a group-by). A
 * question about three children therefore moved every device's config through
 * the settings door: 545 calls, 88 808 rows and ~11.5 MB a minute on the live
 * hub (settings door census, 2026-11-30), for rows that change when an operator
 * edits a device or a driver persists its config.
 *
 * Device-manager is that scope's only runtime writer, and every write goes
 * through the settings view the addon wraps (`touchingDeviceConfigWrites`), so
 * the copy is kept fresh BY the write — the owner remembering what it stored,
 * not a second registry (D3, D224). The rules, each the one `fleet-row-memo.ts`
 * holds for the device rows:
 *
 *  - **A write is re-read, never replayed.** A write names its device on both
 *    sides of the statement; the held config is dropped and the next reader
 *    asks the store for THAT device, alone.
 *  - **A failed read is never remembered** (D49, D393): it rejects to its
 *    caller and nothing held changes.
 *  - **A read that started before a write does not hide it.** A touch carries a
 *    sequence number; a read keeps a device's config only when no touch of that
 *    device is newer than the read's start, and a sweep in flight stops being
 *    joined the moment any device is touched.
 *  - **A sweep renews every device the copy has answered about**, not only the
 *    ids of the caller that triggered it — the store read is the same either
 *    way. A device not yet known is read alone and joins the next sweep, so the
 *    steady state is one sweep a window.
 *  - **Concurrent cold batches share ONE sweep**, under the same condition as
 *    the fleet copy: only this process writes the rows, so a reader that joins
 *    has seen no write of ours since the sweep began.
 *  - **It expires, and that window is the ONLY cover for a write made
 *    elsewhere that announces nothing**: a restore of the settings database,
 *    and a raw edit of the rows through the storage admin surface. Neither
 *    names a device to this copy, so either is answered stale for up to
 *    {@link DEVICE_CONFIG_REVALIDATE_MS}. A migration plan editing rows inside
 *    the settings store's process does announce itself: the addon drops the
 *    copy on `migration.applied`. That event may be lost (D8), and then the
 *    window is the cover there too.
 *  - **A delete that bypasses the wrapped view names its device.** Removing a
 *    device, and the admin clean-up of deleted devices' data, delete every
 *    addon's rows of that device centrally; both touch the copy.
 *  - **What is held is the STORED blob, keychain markers included.** A secret
 *    is resolved by `loadConfig` on each call (`device-config-secrets.ts`),
 *    which does not read through this copy, so no plaintext is held here and
 *    a keychain rotation needs no row write to be seen.
 *  - **What is handed out is a copy** (`structuredClone`), never the held object.
 *
 * It serves the READ projections only (`deviceConfigs` on the provider
 * context). A path that reads in order to write back — `persistConfig`,
 * `setLinkedDevices`, a migration swap, removal — and a driver's `loadConfig`
 * keep asking the store.
 */

/** How long a held config answers before the store is asked again. */
export const DEVICE_CONFIG_REVALIDATE_MS = 60_000

/**
 * Devices read one by one while a sweep is still fresh (a written device, or
 * one the copy had not met). Past it the scope is swept again: a bound on
 * round trips, since a sweep is a handful of pages.
 */
export const DEVICE_CONFIG_SINGLE_REREAD_MAX = 32

/** One device's stored config; `{}` when the store answered with no row. */
export type DeviceConfig = Record<string, unknown>

/** The reads the memo may issue; each rejects when the store could not answer. */
export interface DeviceConfigReader {
  /** One device's config, from its own id range. */
  readonly one: (deviceId: number) => Promise<DeviceConfig>
  /** An entry for EVERY id asked for; one read of the whole scope. */
  readonly many: (deviceIds: readonly number[]) => Promise<ReadonlyMap<number, DeviceConfig>>
}

export interface DeviceConfigMemo {
  /** One device's config. Never sweeps the fleet. */
  read(deviceId: number, reader: DeviceConfigReader): Promise<DeviceConfig>
  /** An entry for every id asked for, in the order asked. */
  readMany(
    deviceIds: readonly number[],
    reader: DeviceConfigReader,
  ): Promise<ReadonlyMap<number, DeviceConfig>>
  /** This process wrote, or is writing, the config of `deviceId` (clear included). */
  touched(deviceId: number): void
  /** Forget everything held; the next read asks the store. */
  invalidate(): void
}

interface HeldConfig {
  readonly value: DeviceConfig
  readonly atMs: number
  /** Touch sequence at which the read that supplied it started. */
  readonly startedAt: number
}

export function createDeviceConfigMemo(
  now: () => number = () => Date.now(),
  revalidateMs: number = DEVICE_CONFIG_REVALIDATE_MS,
): DeviceConfigMemo {
  const held = new Map<number, HeldConfig>()
  /** Touched device id → the sequence number of its latest touch. */
  const touchedAt = new Map<number, number>()
  let sequence = 0
  /** Bumped by `invalidate`: a read that started before it is not kept. */
  let generation = 0
  /** When the last whole-scope sweep landed; `null` before the first. */
  let sweptAtMs: number | null = null
  let inFlightSweep: Promise<ReadonlyMap<number, DeviceConfig>> | null = null

  const freshOf = (deviceId: number): HeldConfig | null => {
    const entry = held.get(deviceId)
    return entry !== undefined && now() - entry.atMs < revalidateMs ? entry : null
  }

  /** Keep what a read brought back, unless a later write or a later read owns the device. */
  const keep = (
    deviceId: number,
    value: DeviceConfig,
    startedAt: number,
    startedIn: number,
  ): void => {
    if (generation !== startedIn) return
    if ((touchedAt.get(deviceId) ?? 0) > startedAt) return
    const current = held.get(deviceId)
    if (current !== undefined && current.startedAt > startedAt) return
    held.set(deviceId, { value, atMs: now(), startedAt })
  }

  const readOne = async (deviceId: number, reader: DeviceConfigReader): Promise<DeviceConfig> => {
    const startedAt = sequence
    const startedIn = generation
    const value = await reader.one(deviceId)
    keep(deviceId, value, startedAt, startedIn)
    return value
  }

  const sweep = (
    wanted: readonly number[],
    reader: DeviceConfigReader,
  ): Promise<ReadonlyMap<number, DeviceConfig>> => {
    const startedAt = sequence
    const startedIn = generation
    const run: Promise<ReadonlyMap<number, DeviceConfig>> = (async () => {
      // The store reads the whole scope whatever is asked, so the sweep asks
      // for every device this copy has answered about as well: one read then
      // renews them all, and the callers that follow find them held.
      const got = await reader.many([...new Set([...wanted, ...held.keys()])])
      for (const [deviceId, value] of got) keep(deviceId, value, startedAt, startedIn)
      if (generation === startedIn) sweptAtMs = now()
      return got
    })()
    const settled = (): void => {
      if (inFlightSweep === run) inFlightSweep = null
    }
    run.then(settled, settled)
    inFlightSweep = run
    return run
  }

  return {
    async read(deviceId, reader) {
      const entry = freshOf(deviceId)
      if (entry !== null) return structuredClone(entry.value)
      return structuredClone(await readOne(deviceId, reader))
    },

    async readMany(deviceIds, reader) {
      const ids = [...new Set(deviceIds)]
      const found = new Map<number, DeviceConfig>()
      let missing: number[] = []
      for (const id of ids) {
        const entry = freshOf(id)
        if (entry !== null) found.set(id, entry.value)
        else missing.push(id)
      }
      const sweepIsFresh = sweptAtMs !== null && now() - sweptAtMs < revalidateMs
      if (
        missing.length > 0 &&
        !(sweepIsFresh && missing.length <= DEVICE_CONFIG_SINGLE_REREAD_MAX)
      ) {
        const swept = await (inFlightSweep ?? sweep(missing, reader))
        const left: number[] = []
        for (const id of missing) {
          const value = swept.get(id)
          if (value !== undefined) found.set(id, value)
          else left.push(id)
        }
        // A joined sweep was asked for its own caller's ids, not these.
        missing = left
      }
      if (missing.length > 0) {
        const values = await Promise.all(missing.map((id) => readOne(id, reader)))
        missing.forEach((id, index) => {
          const value = values[index]
          if (value !== undefined) found.set(id, value)
        })
      }
      const out = new Map<number, DeviceConfig>()
      for (const id of ids) out.set(id, structuredClone(found.get(id) ?? {}))
      return out
    },

    touched(deviceId) {
      sequence += 1
      touchedAt.set(deviceId, sequence)
      held.delete(deviceId)
      // A sweep that started before this write must not answer a caller that
      // arrives after it.
      inFlightSweep = null
    },

    invalidate() {
      generation += 1
      held.clear()
      touchedAt.clear()
      sweptAtMs = null
      inFlightSweep = null
    },
  }
}

/** The config reads the provider context carries, and the touch a store-level delete needs. */
export interface DeviceConfigReads {
  /** One device's config, from the owner's copy when it is held. */
  readonly one: (deviceId: number) => Promise<DeviceConfig>
  /** An entry for every id asked for, from the owner's copy when it is held. */
  readonly many: (deviceIds: readonly number[]) => Promise<ReadonlyMap<number, DeviceConfig>>
  /** A write of `deviceId`'s rows that did not go through the wrapped settings view. */
  readonly touched: (deviceId: number) => void
}

/** The two writes of the per-device settings view the owner's copy must hear about. */
export interface DeviceConfigWrites {
  writeDeviceStore(deviceId: number, patch: Record<string, unknown>): Promise<void>
  clearDeviceStore(deviceId: number): Promise<void>
}

/**
 * The same settings view, with every per-device write telling the copy which
 * device it touched — before the statement, so a reader that arrives while it
 * runs asks the store, and after it, failure included, so the reader that
 * follows sees what the store ended up holding.
 */
export function touchingDeviceConfigWrites<T extends DeviceConfigWrites>(
  settings: T,
  memo: Pick<DeviceConfigMemo, 'touched'>,
): T {
  const writing = async (deviceId: number, write: () => Promise<void>): Promise<void> => {
    memo.touched(deviceId)
    try {
      await write()
    } finally {
      memo.touched(deviceId)
    }
  }
  return {
    ...settings,
    writeDeviceStore: (deviceId: number, patch: Record<string, unknown>) =>
      writing(deviceId, () => settings.writeDeviceStore(deviceId, patch)),
    clearDeviceStore: (deviceId: number) =>
      writing(deviceId, () => settings.clearDeviceStore(deviceId)),
  }
}
