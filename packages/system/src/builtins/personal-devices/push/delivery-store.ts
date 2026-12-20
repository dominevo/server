/**
 * The full notification of a push that had to be trimmed (planning#1285 S3), sealed for its
 * phone and kept by the delivery id the push names, so the phone's extension (or the app,
 * hours later, from the Notification Center) fetches it with its device credential at
 * `push/delivery/<deliveryId>`. The body is ciphertext only that phone can open.
 *
 * It is in memory: a hub restart empties it, and the phone then shows what the push carried,
 * without the media. Entries live 24 h; past {@link DELIVERY_STORE_MAX} the oldest goes first.
 * A read does NOT consume it: the notification is re-opened.
 */
import { deliveryPathSegment } from "@dominevo/types";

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

const keyOf = (deliveryId: string, deviceId: number): string =>
  `${deliveryId}\u0000${deviceId}`;

export class PushDeliveryStore {
  private readonly entries = new Map<string, Held>();
  private readonly gone = new Set<string>();

  constructor(private readonly now: () => number) {}

  park(input: {
    deliveryId: string;
    deviceId: number;
    ownerUserId: string;
    sealed: string;
  }): void {
    const at = this.now();
    this.purge(at);
    const key = keyOf(input.deliveryId, input.deviceId);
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

  /** The sealed payload of `deliveryId` for the phone `deviceId`, when `userId` owns it. */
  take(input: {
    deliveryId: string;
    deviceId: number;
    userId: string;
  }): DeliveryTake {
    const key = keyOf(input.deliveryId, input.deviceId);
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

  /**
   * The delivery id a request segment names: the id itself, or the path-safe spelling the push
   * carried (`deliveryPathSegment`, alias included). A segment that names no held id is returned
   * as is, so the read answers its own `unknown`.
   */
  idOfSegment(segment: string, deviceId: number): string {
    const suffix = `\u0000${deviceId}`;
    for (const key of [...this.entries.keys(), ...this.gone]) {
      if (!key.endsWith(suffix)) continue;
      const id = key.slice(0, key.length - suffix.length);
      if (id === segment || deliveryPathSegment(id) === segment) return id;
    }
    return segment;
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
