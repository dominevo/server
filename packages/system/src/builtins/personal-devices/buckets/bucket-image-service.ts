import {
  BUCKET_IMAGE_MAX_BYTES,
  type BucketImage,
  type BucketPerson,
  bucketManagedBy,
  bucketVisibleTo,
  type CapCaller,
  type IScopedLogger,
  type NotificationBucket,
  type NotificationBucketImageTarget,
} from "@dominevo/types";
import { bucketError } from "./bucket-errors.js";
import {
  type BucketAssetStore,
  checkImageBytes,
  type ImageRefusal,
} from "./bucket-asset-store.js";
import type { BucketImageTickets } from "./bucket-asset-tickets.js";
import type { BucketStore } from "./bucket-store.js";

/** Where and how long a person may PUT one image: the path under the addon's route base. */
export interface BucketImageUploadTicket {
  readonly path: string;
  readonly expiresAt: number;
  readonly maxBytes: number;
}

export interface BucketImageCleared {
  readonly cleared: true;
}

/** The route prefix of the byte plane; the app GETs `<prefix>/<hash12>` and PUTs `<prefix>/upload/<ticket>`. */
export const BUCKET_ASSET_PREFIX = "bucket-asset";
export const BUCKET_ASSET_UPLOAD_SEGMENT = "upload";

/** One group's stored image reference. */
export interface GroupImageRow {
  readonly id: string;
  /** `null` = the group has no image; `unreadable` = it holds a value that is not an image reference. */
  readonly image: BucketImage | null | "unreadable";
}

/** What the service needs of the groups, which core-notifier owns: read every image, write one. */
export interface BucketGroupImages {
  /** Every group with its image reference; a read that fails throws. */
  list(): Promise<readonly GroupImageRow[]>;
  /** Set (or clear, with null) the image of one group. */
  set(id: string, image: BucketImage | null): Promise<void>;
}

export interface BucketImageServicePorts {
  readonly store: BucketStore;
  readonly groups: BucketGroupImages;
  readonly assets: BucketAssetStore;
  readonly tickets: BucketImageTickets;
  /** The hub-relative base the app PUTs to, e.g. `/addon/provider-personal-devices`. */
  readonly routeBase: string;
  readonly now: () => number;
  readonly logger: IScopedLogger;
  /** False when the hub gave this addon no data plane: no ticket is handed out then. */
  readonly planeAvailable: boolean;
}

export type ImageAcceptance =
  | { readonly kind: "ok"; readonly image: BucketImage }
  | {
      readonly kind: "refused";
      readonly status: 400 | 403 | 404 | 413;
      readonly reason: ImageRefusal | "no-ticket" | "not-found" | "not-allowed";
    };

type Gate =
  | { readonly kind: "ok" }
  | { readonly kind: "refused"; readonly code: "not-found" | "not-allowed" };

function personOf(caller: CapCaller): BucketPerson {
  return { userId: caller.userId, isAdmin: caller.isAdmin };
}

/**
 * The image of a bucket or a group (planning#1281): who may set it, the one-shot upload, the
 * content-addressed store and the sweep that deletes an image nothing references any more. A
 * bucket is gated like its `update`; a group (an instance of core-notifier, admin only) by the
 * administrator flag.
 */
export class BucketImageService {
  private sweeping: Promise<unknown> = Promise.resolve();

  constructor(private readonly ports: BucketImageServicePorts) {}

  /** The store the byte plane reads from. */
  get assetStore(): BucketAssetStore {
    return this.ports.assets;
  }

  async requestUpload(input: {
    readonly target: NotificationBucketImageTarget;
    readonly caller: CapCaller;
  }): Promise<BucketImageUploadTicket> {
    if (!this.ports.planeAvailable) throw bucketError("images-unavailable");
    await this.assertGate(input.target, personOf(input.caller));
    const ticket = this.ports.tickets.mint({
      target: input.target,
      userId: input.caller.userId,
    });
    return {
      path: `${this.ports.routeBase}/${BUCKET_ASSET_PREFIX}/${BUCKET_ASSET_UPLOAD_SEGMENT}/${ticket.id}`,
      expiresAt: ticket.expiresAt,
      maxBytes: BUCKET_IMAGE_MAX_BYTES,
    };
  }

  async clear(input: {
    readonly target: NotificationBucketImageTarget;
    readonly caller: CapCaller;
  }): Promise<BucketImageCleared> {
    await this.assertGate(input.target, personOf(input.caller));
    await this.write(input.target, null);
    await this.sweep();
    return { cleared: true as const };
  }

  /**
   * The upload itself: the ticket is taken (once, whatever follows), the body checked, stored under
   * its hash and set on the target. The person must be the one the ticket was minted for, and is
   * gated again: a bucket that was unshared since is refused.
   */
  async accept(input: {
    readonly ticket: string;
    readonly caller: CapCaller;
    readonly body: Uint8Array;
  }): Promise<ImageAcceptance> {
    const ticket = this.ports.tickets.take(input.ticket);
    if (ticket === null || ticket.userId !== input.caller.userId) {
      return { kind: "refused", status: 403, reason: "no-ticket" };
    }
    const gate = await this.gate(ticket.target, personOf(input.caller));
    if (gate.kind === "refused") {
      return {
        kind: "refused",
        status: gate.code === "not-found" ? 404 : 403,
        reason: gate.code,
      };
    }
    const checked = checkImageBytes(input.body);
    if (checked.kind === "refused") {
      return {
        kind: "refused",
        status: checked.reason === "too-large" ? 413 : 400,
        reason: checked.reason,
      };
    }
    const { image } = checked;
    await this.ports.assets.whilePending(image.hash, async () => {
      await this.ports.assets.put(image.hash, input.body);
      await this.write(ticket.target, image);
    });
    await this.sweep();
    return { kind: "ok", image };
  }

  /**
   * Delete every stored image no bucket and no group references. A read that fails changes
   * nothing: an unreadable group list must not make every group image look orphaned (D49).
   */
  sweep(): Promise<number> {
    const run = this.sweeping.then(() => this.sweepOnce());
    this.sweeping = run.catch(() => undefined);
    return run;
  }

  private async sweepOnce(): Promise<number> {
    try {
      // The write generation is taken BEFORE anything is read: a write that starts or lands while
      // the references are read (it moves the generation) makes the sweep defer every delete.
      const assets = this.ports.assets;
      const generation = assets.writeGeneration();
      const stored = await assets.list();
      if (stored.length === 0) return 0;
      const referenced = new Set<string>();
      for (const bucket of await this.ports.store.list()) {
        if (bucket.image !== undefined) referenced.add(bucket.image.hash);
      }
      const groups = await this.confirmedGroups();
      for (const group of groups) {
        if (group.image === "unreadable") {
          this.ports.logger.warn(
            "bucket images: a group holds an image value that cannot be read, nothing deleted",
            { meta: { groupId: group.id } },
          );
          return 0;
        }
        if (group.image !== null) referenced.add(group.image.hash);
      }
      if (assets.writeGeneration() !== generation) {
        this.ports.logger.info(
          "bucket images: an image was written during the sweep, deferred",
        );
        return 0;
      }
      let removed = 0;
      for (const hash of stored) {
        if (referenced.has(hash) || assets.isPending(hash)) continue;
        await assets.remove(hash);
        removed += 1;
      }
      if (removed > 0) {
        this.ports.logger.info("bucket images: unreferenced images deleted", {
          meta: { removed },
        });
      }
      return removed;
    } catch (err: unknown) {
      this.ports.logger.warn(
        "bucket images: the sweep could not read the references, nothing deleted",
        {
          meta: { error: err instanceof Error ? err.message : String(err) },
        },
      );
      return 0;
    }
  }

  /** An empty group list is believed only when a second read says the same (D49). */
  private async confirmedGroups(): Promise<readonly GroupImageRow[]> {
    const first = await this.ports.groups.list();
    if (first.length > 0) return first;
    return this.ports.groups.list();
  }

  private async write(
    target: NotificationBucketImageTarget,
    image: BucketImage | null,
  ): Promise<void> {
    if (target.kind === "group") {
      await this.ports.groups.set(target.id, image);
      return;
    }
    // The store has no field patch: this read-modify-put can lose an update or revive a bucket
    // deleted in between (the same window `update` has).
    const bucket = await this.ports.store.get(target.id);
    if (bucket === null) throw bucketError("not-found");
    const { image: _previous, ...rest } = bucket;
    const next: NotificationBucket = {
      ...rest,
      ...(image === null ? {} : { image }),
      updatedAt: this.ports.now(),
    };
    await this.ports.store.put(next);
  }

  private async assertGate(
    target: NotificationBucketImageTarget,
    person: BucketPerson,
  ): Promise<void> {
    const gate = await this.gate(target, person);
    if (gate.kind === "refused") throw bucketError(gate.code);
  }

  private async gate(
    target: NotificationBucketImageTarget,
    person: BucketPerson,
  ): Promise<Gate> {
    if (target.kind === "group") {
      // A group is an instance only an administrator edits.
      if (!person.isAdmin) return { kind: "refused", code: "not-allowed" };
      const groups = await this.ports.groups.list();
      return groups.some((group) => group.id === target.id)
        ? { kind: "ok" }
        : { kind: "refused", code: "not-found" };
    }
    const bucket = await this.ports.store.get(target.id);
    if (bucket === null || !bucketVisibleTo(bucket, person))
      return { kind: "refused", code: "not-found" };
    return bucketManagedBy(bucket, person)
      ? { kind: "ok" }
      : { kind: "refused", code: "not-allowed" };
  }
}
