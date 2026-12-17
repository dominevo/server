import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { AdaptiveSession } from "../session";
import { makeSession } from "./session-pli-fixture";

describe("AnnexB keyframe re-send on PLI (planning#1322)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  function wire(session: AdaptiveSession): number[] {
    const sentAt: number[] = [];
    Reflect.set(session, "sendVideoItem", () => {
      sentAt.push(Date.now());
      return true;
    });
    return sentAt;
  }

  it("logs the re-send with deviceId, bytes, packet count and mode", () => {
    const { session, logs } = makeSession();
    wire(session);
    Reflect.apply(Reflect.get(session, "handlePli"), session, []);
    const line = logs.find(
      (l) => l.message === "PLI received — re-sending cached keyframe",
    );
    expect(line?.tags).toEqual({ deviceId: 615 });
    expect(line?.meta).toMatchObject({ mode: "paced", resendsTotal: 1 });
    expect(Number(line?.meta["packets"])).toBeGreaterThan(100);
    expect(Number(line?.meta["totalBytes"])).toBeGreaterThan(130_000);
  });

  it("does not put the whole keyframe on the wire synchronously", () => {
    const { session } = makeSession();
    const sentAt = wire(session);
    Reflect.apply(Reflect.get(session, "handlePli"), session, []);
    const first = sentAt.length;
    expect(first).toBeGreaterThan(0);
    expect(first).toBeLessThan(110);
    vi.advanceTimersByTime(1_000);
    expect(sentAt.length).toBeGreaterThan(first);
    expect(Math.max(...sentAt) - Math.min(...sentAt)).toBeGreaterThan(0);
  });

  it("a second PLI during the in-flight paced re-send starts no second one", () => {
    const { session } = makeSession();
    const sentAt = wire(session);
    Reflect.apply(Reflect.get(session, "handlePli"), session, []);
    vi.advanceTimersByTime(10);
    // Past the cooldown, but the paced one is still draining.
    Reflect.set(session, "lastPliResendAt", 0);
    const before = sentAt.length;
    Reflect.apply(Reflect.get(session, "handlePli"), session, []);
    expect(sentAt.length).toBe(before);
    vi.advanceTimersByTime(2_000);
    const total = sentAt.length;
    // one keyframe only: SPS + PPS + IDR fragments, not twice that
    expect(total).toBeLessThan(130);
  });
});
