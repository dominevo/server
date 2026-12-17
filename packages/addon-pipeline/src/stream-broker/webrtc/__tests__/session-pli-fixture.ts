import { AdaptiveSession } from "../session";

/**
 * `AdaptiveSession` cannot load werift under vitest (see
 * `session-pli-wiring.spec.ts`), so the session is built off its prototype and
 * only the members the PLI / receiver-report paths touch are set.
 */
export interface LogCall {
  readonly message: string;
  readonly tags: { deviceId?: number } | undefined;
  readonly meta: Record<string, unknown>;
}

export function makeSession(): { session: AdaptiveSession; logs: LogCall[] } {
  const logs: LogCall[] = [];
  const log = (
    message: string,
    ctx?: { tags?: { deviceId?: number }; meta?: Record<string, unknown> },
  ) => {
    logs.push({ message, tags: ctx?.tags, meta: ctx?.meta ?? {} });
  };
  const session: AdaptiveSession = Object.create(AdaptiveSession.prototype);
  Reflect.set(session, "logger", {
    info: log,
    debug: log,
    warn: log,
    error: log,
  });
  Reflect.set(session, "deviceId", 615);
  Reflect.set(session, "sessionId", "sess-1");
  Reflect.set(session, "consumerKind", "alexa");
  Reflect.set(session, "rtpPacketsSent", 0);
  Reflect.set(session, "pliReceivedTotal", 0);
  Reflect.set(session, "pliSuppressedTotal", 0);
  Reflect.set(session, "pliRefusedTotal", 0);
  Reflect.set(session, "lastPliResendAt", 0);
  Reflect.set(session, "keyframeResendsTotal", 0);
  Reflect.set(session, "lastKeyframeResendAt", 0);
  Reflect.set(session, "liveFeedGated", false);
  Reflect.set(session, "rtpBootstrap", null);
  Reflect.set(session, "negotiatedCodec", "H264");
  Reflect.set(session, "activeRtpReplay", null);
  Reflect.set(session, "activeNalResend", null);
  // ~110 packets: one IDR NAL of 130 kB (FU-A fragments) after SPS/PPS.
  Reflect.set(session, "lastKeyframeNals", [
    Buffer.from([0x67, 1, 2, 3]),
    Buffer.from([0x68, 4]),
    Buffer.concat([Buffer.from([0x65]), Buffer.alloc(130_000, 7)]),
  ]);
  Reflect.set(session, "sendRtpTimestamp", () => 1234);
  return { session, logs };
}
