import {
  DoorbellCallEntrySchema,
  type DoorbellCallEntry,
  type IScopedLogger,
} from "@dominevo/types";
import { z } from "zod";
import { KeyedSerialiser } from "../../shared/serialise-per-key.js";

/** The per-device settings key of a doorbell's call list (D865). Absent IS "reaches nobody". */
export const DOORBELL_CALL_KEY = "doorbellCall";

/**
 * What one doorbell stores. `cameraId` is the camera an answered call opens, resolved when the
 * list is saved: the press is a one-shot event and never waits on a read to learn it (D49).
 */
export type DoorbellCallSetting = {
  readonly cameraId: number;
  readonly entries: DoorbellCallEntry[];
};
export const DoorbellCallSettingSchema: z.ZodType<DoorbellCallSetting> =
  z.object({
    cameraId: z.number().int().positive(),
    entries: z.array(DoorbellCallEntrySchema),
  });

/** The slice of `ctx.settings` the list persists through. */
export interface DoorbellCallSettingsBackend {
  readDeviceStoreBatch(
    deviceIds: readonly number[],
  ): Promise<ReadonlyMap<number, Record<string, unknown>>>;
  listDeviceStoreIds(): Promise<readonly number[]>;
  writeDeviceStore(
    deviceId: number,
    patch: Record<string, unknown>,
  ): Promise<void>;
}

export interface DoorbellCallSettingsDeps {
  readonly settings: DoorbellCallSettingsBackend;
  readonly logger: IScopedLogger;
}

/** What the press reads: the list, nothing stored, or a store that has not answered yet. */
export type DoorbellCallSettingRead =
  | { readonly kind: "unknown" }
  | { readonly kind: "none" }
  | { readonly kind: "set"; readonly setting: DoorbellCallSetting };

/**
 * The call lists, mirrored in memory. The press reads the mirror only; the mirror is filled at
 * boot and after every save, and a failed load keeps what is already there.
 */
export class DoorbellCallSettingsStore {
  private readonly byDevice = new Map<number, DoorbellCallSetting>();
  private loaded = false;
  private readonly writes = new KeyedSerialiser();
  private loading: Promise<void> | null = null;
  /** The doorbells saved while a load is out: what the load read of them is older. */
  private readonly savedWhileLoading = new Set<number>();
  private changed: () => void = () => {};

  constructor(private readonly deps: DoorbellCallSettingsDeps) {}

  /** Told after every load that answered and every save. */
  onChanged(listener: () => void): void {
    this.changed = listener;
  }

  /** The doorbells that have a call list. */
  doorbellIds(): readonly number[] {
    return [...this.byDevice.keys()];
  }

  /** Callers that ask while a load is out share it. Never rejects. */
  load(): Promise<void> {
    this.loading ??= this.readAll();
    return this.loading;
  }

  private async readAll(): Promise<void> {
    this.savedWhileLoading.clear();
    try {
      const ids = await this.deps.settings.listDeviceStoreIds();
      const blobs = await this.deps.settings.readDeviceStoreBatch(ids);
      const next = new Map<number, DoorbellCallSetting>();
      for (const [deviceId, blob] of blobs) {
        const stored = blob[DOORBELL_CALL_KEY];
        if (stored === undefined || stored === null) continue;
        const parsed = DoorbellCallSettingSchema.safeParse(stored);
        if (parsed.success) {
          next.set(deviceId, parsed.data);
        } else {
          this.deps.logger.warn(
            "doorbell call list unreadable: this doorbell reaches nobody",
            {
              tags: { deviceId },
              meta: { error: parsed.error.message },
            },
          );
        }
      }
      for (const deviceId of [...this.byDevice.keys()]) {
        if (!this.savedWhileLoading.has(deviceId)) this.byDevice.delete(deviceId);
      }
      for (const [deviceId, setting] of next) {
        if (!this.savedWhileLoading.has(deviceId)) this.byDevice.set(deviceId, setting);
      }
      this.loaded = true;
      this.changed();
    } catch (err: unknown) {
      this.deps.logger.warn(
        "doorbell call lists not loaded: keeping the ones in memory",
        {
          meta: {
            error: err instanceof Error ? err.message : String(err),
            kept: this.byDevice.size,
          },
        },
      );
    } finally {
      this.loading = null;
    }
  }

  /**
   * Run `task` after every earlier one of this doorbell: each change of a list is a read and a
   * write, and two of them must never interleave.
   */
  exclusive<T>(deviceId: number, task: () => Promise<T>): Promise<T> {
    return this.writes.run(String(deviceId), task);
  }

  /** What `read` says once the lists are loaded. Throws when they cannot be: not known is not none (D49). */
  async readLoaded(deviceId: number): Promise<readonly DoorbellCallEntry[]> {
    // The boot load is fire-and-forget and gives up, so a reader that may write asks once more.
    if (!this.loaded) await this.load();
    if (!this.loaded) throw new Error("the doorbell call lists are not loaded yet");
    return this.byDevice.get(deviceId)?.entries ?? [];
  }

  read(deviceId: number): DoorbellCallSettingRead {
    const setting = this.byDevice.get(deviceId);
    if (setting !== undefined) return { kind: "set", setting };
    return this.loaded ? { kind: "none" } : { kind: "unknown" };
  }

  /** The camera of each doorbell with a call list, in doorbell id order. */
  cameraIds(): readonly number[] {
    return [...this.byDevice]
      .toSorted(([a], [b]) => a - b)
      .map(([, setting]) => setting.cameraId);
  }

  /** Save the list; the mirror follows only a write that landed. An empty list is removed. */
  async write(deviceId: number, setting: DoorbellCallSetting): Promise<void> {
    if (setting.entries.length === 0) {
      await this.deps.settings.writeDeviceStore(deviceId, {
        [DOORBELL_CALL_KEY]: undefined,
      });
      this.byDevice.delete(deviceId);
    } else {
      await this.deps.settings.writeDeviceStore(deviceId, {
        [DOORBELL_CALL_KEY]: setting,
      });
      this.byDevice.set(deviceId, setting);
    }
    if (this.loading !== null) this.savedWhileLoading.add(deviceId);
    this.changed();
  }

  /**
   * A duplicate phone is folded into the survivor (planning#1301): every doorbell list that names
   * `device:<from>` names `device:<to>` instead. A list that already names the survivor keeps ITS
   * entry (and mode) and loses the duplicate's. A store that has not answered yet throws: not known
   * is not none (D49). A dry run writes nothing.
   */
  async repointRecipient(
    from: number,
    to: number,
    dryRun: boolean,
  ): Promise<readonly DoorbellCallMove[]> {
    // The boot load is fire-and-forget and gives up, so the fold asks once more.
    if (!this.loaded) await this.load();
    if (!this.loaded) throw new Error("the doorbell call lists are not loaded yet");
    const named = `device:${from}`;
    const survivor = `device:${to}`;
    const moves: DoorbellCallMove[] = [];
    for (const doorbellId of [...this.byDevice.keys()]) {
      await this.exclusive(doorbellId, async () => {
        const setting = this.byDevice.get(doorbellId);
        if (setting === undefined || !setting.entries.some((entry) => entry.recipient === named)) {
          return;
        }
        const both = setting.entries.some((entry) => entry.recipient === survivor);
        moves.push({ doorbellId, outcome: both ? "merged" : "repointed" });
        if (dryRun) return;
        const entries = both
          ? setting.entries.filter((entry) => entry.recipient !== named)
          : setting.entries.map((entry) =>
              entry.recipient === named ? { ...entry, recipient: survivor } : entry,
            );
        await this.write(doorbellId, { ...setting, entries });
      });
    }
    return moves;
  }
}

/** One doorbell list a re-point touched. */
export interface DoorbellCallMove {
  readonly doorbellId: number;
  readonly outcome: "repointed" | "merged";
}
