import {
  type BucketGrant,
  type MuteInput,
  type BucketUserState,
  type BucketMessage,
  type BucketPerson,
  type BucketPostView,
  type BucketRecipientOutcome,
  type BucketSendSummary,
  type BucketView,
  BUCKET_DEFAULT_COLOR,
  BUCKET_EVERY_USER,
  BUCKET_MAX_PER_OWNER,
  SYSTEM_BUCKET_NAMES,
  type CapCaller,
  type INotificationBucketsProvider,
  type IScopedLogger,
  type NotificationBucket,
  type NotificationBucketCreateInput,
  type NotificationBucketImageTarget,
  type NotificationBucketSetMyStateInput,
  type NotificationBucketUpdateInput,
  bucketManagedBy,
  muteAt,
  bucketReaches,
  bucketTargetId,
  bucketVisibleTo,
  isSystemBucketName,
  NOTIFICATION_AUDIENCES,
  audienceTargetId,
} from "@dominevo/types";
import { bucketError } from "./bucket-errors.js";
import type {
  BucketImageCleared,
  BucketImageService,
  BucketImageUploadTicket,
} from "./bucket-image-service.js";
import type { BucketPostStore } from "./bucket-post-store.js";
import type { BucketSendLimiter } from "./bucket-send-limiter.js";
import type { BucketStore } from "./bucket-store.js";

/** What a post reached: the totals and each person's outcome. */
export interface BucketDelivery {
  readonly summary: BucketSendSummary;
  readonly recipients: readonly BucketRecipientOutcome[];
}

/** What the service needs of the fan-out: one post to one bucket. */
export type BucketDeliver = (
  bucket: NotificationBucket,
  message: BucketMessage,
  sender: string,
) => Promise<BucketDelivery>;

/** A user of the hub as the grants and the dispatch re-check read them. */
export interface BucketAccount {
  readonly id: string;
  readonly isAdmin: boolean;
  readonly disabled: boolean;
}

export interface BucketServicePorts {
  readonly store: BucketStore;
  readonly posts: BucketPostStore;
  readonly deliver: BucketDeliver;
  /** One burst per notification bucket. */
  readonly limiter: BucketSendLimiter;
  /** One burst per sender, across every bucket. */
  readonly senderLimiter: BucketSendLimiter;
  /** Every user of the hub. A read that fails fails the call. */
  readonly users: () => Promise<readonly BucketAccount[]>;
  readonly now: () => number;
  readonly newId: () => string;
  readonly logger: IScopedLogger;
  /** The images of buckets and groups; absent, a bucket's image is neither set nor swept. */
  readonly images?: BucketImageService;
}

/** Grants without the owner, one per user, `manage` winning over `receive`. */
function tidyGrants(
  grants: readonly BucketGrant[],
  ownerUserId: string | null,
): readonly BucketGrant[] {
  const byUser = new Map<string, BucketGrant>();
  for (const grant of grants) {
    if (grant.userId === ownerUserId) continue;
    const kept = byUser.get(grant.userId);
    if (
      kept === undefined ||
      (kept.level === "receive" && grant.level === "manage")
    ) {
      byUser.set(grant.userId, grant);
    }
  }
  return [...byUser.values()];
}

function personOf(caller: CapCaller): BucketPerson {
  return { userId: caller.userId, isAdmin: caller.isAdmin };
}

/**
 * The `notification-buckets` provider. Every method keys on the caller's own `userId`: nothing
 * here lists another user's buckets, so the cap may be minted into a person's token. A bucket the
 * caller cannot see is `not-found`, never `not-allowed`, so its existence stays private.
 */
export class BucketService implements INotificationBucketsProvider {
  constructor(private readonly ports: BucketServicePorts) {}

  async list(input: {
    readonly caller: CapCaller;
  }): Promise<{ readonly buckets: BucketView[] }> {
    const person = personOf(input.caller);
    const states = await this.ports.store.statesOfUser(person.userId);
    const buckets: BucketView[] = [];
    for (const bucket of await this.ports.store.list()) {
      // Reached, not merely manageable: an administrator manages every bucket but is not listed
      // another person's private one.
      if (!bucketReaches(bucket, person)) continue;
      buckets.push(this.viewOf(bucket, person, states.get(bucket.id)));
    }
    return { buckets };
  }

  async create(
    input: NotificationBucketCreateInput & { readonly caller: CapCaller },
  ): Promise<BucketView> {
    const person = personOf(input.caller);
    const grants = input.grants ?? [];
    this.assertEveryoneAllowed(grants, person, []);
    await this.assertGrantUsers(grants);
    await this.assertNameFree(input.name);
    if (!person.isAdmin) await this.assertRoomToOwn(person.userId);
    const now = this.ports.now();
    const bucket: NotificationBucket = {
      id: this.ports.newId(),
      name: input.name,
      glyph: input.glyph,
      color: input.color ?? BUCKET_DEFAULT_COLOR,
      system: false,
      ownerUserId: person.userId,
      grants: [...tidyGrants(grants, person.userId)],
      createdAt: now,
      updatedAt: now,
    };
    await this.ports.store.put(bucket);
    this.ports.logger.info("notification bucket created", {
      meta: {
        bucketId: bucket.id,
        owner: bucket.ownerUserId,
        grants: bucket.grants.length,
      },
    });
    return this.viewOf(bucket, person, undefined);
  }

  async update(
    input: NotificationBucketUpdateInput & { readonly caller: CapCaller },
  ): Promise<BucketView> {
    const person = personOf(input.caller);
    const bucket = await this.managed(input.id, person);
    if (bucket.system && input.grants !== undefined)
      throw bucketError("system-bucket");
    if (input.grants !== undefined) {
      // A manage grantee posts and restyles the bucket; who it is shared with is the owner's.
      if (!person.isAdmin && bucket.ownerUserId !== person.userId) {
        throw bucketError("grants-owner-only");
      }
      this.assertEveryoneAllowed(input.grants, person, bucket.grants);
      await this.assertGrantUsers(input.grants);
    }
    if (input.name !== undefined && !bucket.system)
      await this.assertNameFree(input.name);
    const next: NotificationBucket = {
      ...bucket,
      ...(input.name === undefined ? {} : { name: input.name }),
      ...(input.glyph === undefined ? {} : { glyph: input.glyph }),
      ...(input.color === undefined ? {} : { color: input.color }),
      ...(input.grants === undefined
        ? {}
        : { grants: [...tidyGrants(input.grants, bucket.ownerUserId)] }),
      updatedAt: this.ports.now(),
    };
    await this.ports.store.put(next);
    const state = (await this.ports.store.statesOfUser(person.userId)).get(
      next.id,
    );
    return this.viewOf(next, person, state);
  }

  async delete(input: {
    readonly id: string;
    readonly caller: CapCaller;
  }): Promise<{ readonly deleted: true }> {
    const person = personOf(input.caller);
    const bucket = await this.visible(input.id, person);
    if (bucket.system) throw bucketError("system-bucket");
    if (!person.isAdmin && bucket.ownerUserId !== person.userId)
      throw bucketError("not-allowed");
    await this.ports.store.delete(bucket.id);
    // The bucket's image goes with it unless another bucket or a group still shows it.
    await this.ports.images?.sweep();
    this.ports.limiter.forget(bucket.id);
    this.ports.logger.info("notification bucket deleted", {
      meta: { bucketId: bucket.id, by: person.userId },
    });
    return { deleted: true as const };
  }

  async requestImageUpload(input: {
    readonly target: NotificationBucketImageTarget;
    readonly caller: CapCaller;
  }): Promise<BucketImageUploadTicket> {
    return this.images().requestUpload(input);
  }

  async clearImage(input: {
    readonly target: NotificationBucketImageTarget;
    readonly caller: CapCaller;
  }): Promise<BucketImageCleared> {
    return this.images().clear(input);
  }

  async setMyState(
    input: NotificationBucketSetMyStateInput & { readonly caller: CapCaller },
  ): Promise<BucketView> {
    const person = personOf(input.caller);
    const bucket = await this.visible(input.id, person);
    const previous = await this.ports.store.getState(bucket.id, person.userId);
    const now = this.ports.now();
    const mute = muteRequested(input);
    if (
      mute?.mode === "until" &&
      (mute.until <= now || mute.until > now + BUCKET_MUTE_MAX_MS)
    ) {
      throw bucketError("invalid-mute");
    }
    const next: BucketUserState = {
      bucketId: bucket.id,
      userId: person.userId,
      ...muteFields(mute, previous),
      customName:
        input.customName === undefined
          ? (previous?.customName ?? null)
          : input.customName,
    };
    await this.ports.store.putState(next);
    return this.viewOf(bucket, person, next);
  }

  async sendMessage(input: {
    readonly id: string;
    readonly message: BucketMessage;
    readonly caller: CapCaller;
  }): Promise<BucketSendSummary> {
    const person = personOf(input.caller);
    const bucket = await this.managed(input.id, person);
    const now = this.ports.now();
    const sender = this.ports.senderLimiter.admit(person.userId, now);
    if (!sender.allowed) {
      this.ports.logger.warn(
        "notification bucket post refused: the sender is rate limited",
        {
          meta: {
            bucketId: bucket.id,
            by: person.userId,
            retryAfterMs: sender.retryAfterMs,
          },
        },
      );
      throw bucketError("rate-limited", Math.ceil(sender.retryAfterMs / 1000));
    }
    const admission = this.ports.limiter.admit(bucket.id, now);
    if (!admission.allowed) {
      this.ports.logger.warn("notification bucket post refused: rate limited", {
        meta: {
          bucketId: bucket.id,
          by: person.userId,
          retryAfterMs: admission.retryAfterMs,
        },
      });
      throw bucketError(
        "rate-limited",
        Math.ceil(admission.retryAfterMs / 1000),
      );
    }
    const delivery = await this.ports.deliver(
      bucket,
      input.message,
      person.userId,
    );
    await this.record(bucket, input.message, person.userId, delivery);
    return delivery.summary;
  }

  /**
   * The buckets that REACH a user (owned, granted at any level, system), as the target ids a delivery
   * to the bucket names: who a delivery went to, not who may post to it. Same person rules as
   * {@link usableBy}.
   */
  async receivedBy(input: {
    readonly userId?: string | undefined;
    readonly caller?: CapCaller | undefined;
  }): Promise<{ readonly bucketIds: string[]; readonly targetIds: string[] }> {
    const person = await this.personFor(input.userId, input.caller);
    if (person === null) return { bucketIds: [], targetIds: [] };
    const ids: string[] = [];
    for (const bucket of await this.ports.store.list()) {
      if (bucketReaches(bucket, person)) ids.push(bucket.id);
    }
    return { bucketIds: ids, targetIds: ids.map(bucketTargetId) };
  }

  /**
   * The buckets a user may address a rule to: the ones they manage. The caller's own answer
   * unless the call is in-process (no caller: the notification center asking for a user) or the
   * caller is an administrator, who may ask for another user. A user who does not exist or is
   * disabled can address nothing (fail closed).
   */
  async usableBy(input: {
    readonly userId?: string | undefined;
    readonly caller?: CapCaller | undefined;
  }): Promise<{ readonly bucketIds: string[]; readonly targetIds: string[] }> {
    const person = await this.personFor(input.userId, input.caller);
    if (person === null) return { bucketIds: [], targetIds: [] };
    const ids: string[] = [];
    for (const bucket of await this.ports.store.list()) {
      if (bucketManagedBy(bucket, person)) ids.push(bucket.id);
    }
    // The audiences are administrator-authored; everyone else addresses groups and themselves.
    const audiences = person.isAdmin
      ? NOTIFICATION_AUDIENCES.map(audienceTargetId)
      : [];
    return {
      bucketIds: ids,
      targetIds: [...audiences, ...ids.map(bucketTargetId)],
    };
  }

  /** The external posts the caller sent or received; an administrator's `all` is every post. */
  async history(input: {
    readonly userId?: string | undefined;
    readonly all?: boolean | undefined;
    readonly since?: number | undefined;
    readonly until?: number | undefined;
    readonly limit: number;
    readonly caller?: CapCaller | undefined;
  }): Promise<{ readonly posts: BucketPostView[] }> {
    const mayAskForAll = input.caller === undefined || input.caller.isAdmin;
    const query = {
      since: input.since,
      until: input.until,
      limit: input.limit,
    };
    if (input.all === true && mayAskForAll) {
      return {
        posts: [...(await this.ports.posts.read({ kind: "everyone" }, query))],
      };
    }
    const person = await this.personFor(input.userId, input.caller);
    if (person === null) return { posts: [] };
    return {
      posts: [
        ...(await this.ports.posts.read({ kind: "person", person }, query)),
      ],
    };
  }

  /** The person a call is about, or null when the user is unknown or disabled. */
  private async personFor(
    userId: string | undefined,
    caller: CapCaller | undefined,
  ): Promise<BucketPerson | null> {
    if (
      caller !== undefined &&
      (!caller.isAdmin || userId === undefined || userId === caller.userId)
    ) {
      return personOf(caller);
    }
    // In-process, or an administrator naming another user: that user as the hub knows them.
    const named = userId;
    if (named === undefined || named === "") return null;
    const account = (await this.ports.users()).find(
      (user) => user.id === named,
    );
    if (account === undefined || account.disabled) {
      this.ports.logger.warn(
        "notification buckets: the user is unknown or disabled",
        {
          meta: { userId: named },
        },
      );
      return null;
    }
    return { userId: account.id, isAdmin: account.isAdmin };
  }

  /** A post that went out is kept for the history; a failure to keep it never undoes the send. */
  private async record(
    bucket: NotificationBucket,
    message: BucketMessage,
    senderUserId: string,
    delivery: BucketDelivery,
  ): Promise<void> {
    try {
      await this.ports.posts.put({
        id: this.ports.newId(),
        bucketId: bucket.id,
        bucketName: bucket.name,
        senderUserId,
        ...(message.title === undefined ? {} : { title: message.title }),
        body: message.body,
        priority: message.priority ?? 3,
        createdAt: this.ports.now(),
        recipients: [...delivery.recipients],
      });
    } catch (err: unknown) {
      this.ports.logger.warn(
        "notification bucket post delivered but not kept in the history",
        {
          meta: {
            bucketId: bucket.id,
            error: err instanceof Error ? err.message : String(err),
          },
        },
      );
    }
  }

  /** A grant to every user is an administrator's: a non-admin may only keep one already there. */
  private assertEveryoneAllowed(
    grants: readonly BucketGrant[],
    person: BucketPerson,
    existing: readonly BucketGrant[],
  ): void {
    if (person.isAdmin) return;
    for (const grant of grants) {
      if (grant.userId !== BUCKET_EVERY_USER) continue;
      const kept = existing.some(
        (old) => old.userId === BUCKET_EVERY_USER && old.level === grant.level,
      );
      if (!kept) throw bucketError("everyone-admin-only");
    }
  }

  private async assertGrantUsers(
    grants: readonly BucketGrant[],
  ): Promise<void> {
    const named = grants.filter((grant) => grant.userId !== BUCKET_EVERY_USER);
    if (named.length === 0) return;
    const known = new Set((await this.ports.users()).map((user) => user.id));
    for (const grant of named) {
      if (!known.has(grant.userId)) throw bucketError("unknown-user");
    }
  }

  /** A user bucket may not read like a system one: its name would borrow their trust. */
  private async assertNameFree(name: string): Promise<void> {
    const systemNames = (await this.ports.store.list())
      .filter((bucket) => bucket.system)
      .map((bucket) => bucket.name);
    if (isSystemBucketName(name, [...SYSTEM_BUCKET_NAMES, ...systemNames])) {
      throw bucketError("name-reserved");
    }
  }

  private async assertRoomToOwn(userId: string): Promise<void> {
    const owned = (await this.ports.store.list()).filter(
      (bucket) => bucket.ownerUserId === userId,
    ).length;
    if (owned >= BUCKET_MAX_PER_OWNER) throw bucketError("too-many-buckets");
  }

  /**
   * The bucket as the caller sees it. The grants are the manager's to read: anyone else gets only
   * their own grant (and the everyone grant), never another grantee's id.
   */
  private viewOf(
    bucket: NotificationBucket,
    person: BucketPerson,
    state: BucketUserState | undefined,
  ): BucketView {
    const canManage = bucketManagedBy(bucket, person);
    const mute = muteAt(state, this.ports.now());
    return {
      ...bucket,
      grants: canManage
        ? bucket.grants
        : bucket.grants.filter(
            (grant) =>
              grant.userId === person.userId ||
              grant.userId === BUCKET_EVERY_USER,
          ),
      muted: mute.muted,
      mutedUntil: mute.until,
      customName: state?.customName ?? null,
      canManage,
    };
  }

  private images(): BucketImageService {
    const images = this.ports.images;
    if (images === undefined)
      throw new Error("notification buckets: no image store is wired");
    return images;
  }

  /** The bucket, or `not-found` when it does not exist or the caller can neither receive nor manage it. */
  private async visible(
    id: string,
    person: BucketPerson,
  ): Promise<NotificationBucket> {
    const bucket = await this.ports.store.get(id);
    if (bucket === null || !bucketVisibleTo(bucket, person))
      throw bucketError("not-found");
    return bucket;
  }

  private async managed(
    id: string,
    person: BucketPerson,
  ): Promise<NotificationBucket> {
    const bucket = await this.visible(id, person);
    if (!bucketManagedBy(bucket, person)) throw bucketError("not-allowed");
    return bucket;
  }
}

/** A mute set further ahead than this is refused: a snooze, not a second `forever`. */
const BUCKET_MUTE_MAX_MS = 366 * 24 * 60 * 60 * 1000;

/** What the call asks of the mute: `mute` wins over the legacy `muted` flag; undefined keeps it. */
function muteRequested(
  input: NotificationBucketSetMyStateInput,
): MuteInput | undefined {
  if (input.mute !== undefined) return input.mute;
  if (input.muted === undefined) return undefined;
  return { mode: input.muted ? "forever" : "off" };
}

/** The mute columns of the row to write: the request, or the previous row untouched. */
function muteFields(
  mute: MuteInput | undefined,
  previous: BucketUserState | null | undefined,
): Pick<BucketUserState, "muted" | "mutedUntil"> {
  switch (mute?.mode) {
    case "off":
      return { muted: false, mutedUntil: null };
    case "forever":
      return { muted: true, mutedUntil: null };
    case "until":
      return { muted: true, mutedUntil: mute.until };
    case undefined:
      return {
        muted: previous?.muted ?? false,
        mutedUntil: previous?.mutedUntil ?? null,
      };
  }
}
