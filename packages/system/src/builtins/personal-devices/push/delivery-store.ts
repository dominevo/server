/**
 * The full notification of a push that had to be trimmed (planning#1285 S3), sealed for its
 * phone and kept by the opaque `dlv_` reference the push names (`n`), so the phone's extension (or the app,
 * hours later, from the Notification Center) fetches it with its device credential at
 * `push/delivery/<dlv>`. The body is ciphertext only that phone can open.
 *
 * It is in memory: a hub restart empties it, and the phone then shows what the push carried,
 * without the media. Entries live 24 h; past {@link DELIVERY_STORE_MAX} the oldest goes first.
 * A read does NOT consume it: the notification is re-opened.
 */
export const DELIVERY_STORE_TTL_MS: number = 24 * 3600_000;
export const DELIVERY_STORE_MAX = 2000;

/** Why a read refused; typed on the wire and in the log. */
export type DeliveryMissReason = "unknown" | "expired" | "not-owner";

export type DeliveryTake =
  | { readonly kind: "hit"; readonly sealed: string }
  | { readonly kind: "miss"; readonly reason: DeliveryMissReason };

interface Held {
  readonly ownerUserId: string;
  readonly sealed: string;
  readonly expiresAt: number;
}

const keyOf = (deliveryRef: string, deviceId: number): string =>
  `${deliveryRef}\u0000${deviceId}`;

export class PushDeliveryStore {
  private readonly entries = new Map<string, Held>();
  private readonly gone = new Set<string>();

  constructor(private readonly now: () => number) {}

  park(input: {
    deliveryRef: string;
    deviceId: number;
    ownerUserId: string;
    sealed: string;
  }): void {
    const at = this.now();
    this.purge(at);
    const key = keyOf(input.deliveryRef, input.deviceId);
    this.entries.delete(key);
    this.entries.set(key, {
      ownerUserId: input.ownerUserId,
      sealed: input.sealed,
      expiresAt: at + DELIVERY_STORE_TTL_MS,
    });
    while (this.entries.size > DELIVERY_STORE_MAX) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
      this.forget(oldest);
    }
  }

  /** The sealed payload of `deliveryRef` for the phone `deviceId`, when `userId` owns it. */
  take(input: {
    deliveryRef: string;
    deviceId: number;
    userId: string;
  }): DeliveryTake {
    const key = keyOf(input.deliveryRef, input.deviceId);
    const held = this.entries.get(key);
    if (held === undefined) {
      return {
        kind: "miss",
        reason: this.gone.has(key) ? "expired" : "unknown",
      };
    }
    if (held.expiresAt <= this.now()) {
      this.entries.delete(key);
      this.forget(key);
      return { kind: "miss", reason: "expired" };
    }
    if (held.ownerUserId !== input.userId)
      return { kind: "miss", reason: "not-owner" };
    return { kind: "hit", sealed: held.sealed };
  }

  size(): number {
    return this.entries.size;
  }

  private purge(at: number): void {
    for (const [key, held] of this.entries) {
      if (held.expiresAt > at) continue;
      this.entries.delete(key);
      this.forget(key);
    }
  }

  private forget(key: string): void {
    this.gone.add(key);
    if (this.gone.size > DELIVERY_STORE_MAX) {
      const oldest = this.gone.values().next().value;
      if (oldest !== undefined) this.gone.delete(oldest);
    }
  }
}
