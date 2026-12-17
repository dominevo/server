import { describe, it, expect } from "vitest";
import { makeSession } from "./session-pli-fixture";

describe("receiver report log (planning#1322)", () => {
  it("carries the numeric deviceId tag and the loss fields", () => {
    const { session, logs } = makeSession();
    Reflect.apply(Reflect.get(session, "logReceiverReport"), session, [
      {
        fractionLost: 128,
        packetsLost: 42,
        highestSequence: 9001,
        jitter: 900,
      },
    ]);
    const line = logs.find((l) => l.message === "webrtc receiver report");
    expect(line?.tags).toEqual({ deviceId: 615 });
    expect(line?.meta).toMatchObject({
      sessionId: "sess-1",
      lossPct: 50,
      cumulativeLost: 42,
      highestSequence: 9001,
      jitterMs: 10,
      resendsTotal: 0,
      sinceLastResendMs: -1,
    });
  });
});
