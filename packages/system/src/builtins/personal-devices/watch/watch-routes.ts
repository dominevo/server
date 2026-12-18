import type { IncomingMessage, ServerResponse } from "node:http";
import {
  CALLER_DEVICE_BINDING_HEADER,
  CALLER_USER_ID_HEADER,
  type DataPlaneHandler,
  type IAddonHttpRoute,
  type IScopedLogger,
  type PersonalDeviceAppState,
  PersonalDeviceAppStateSchema,
  type PersonalDeviceBatteryReport,
  PersonalDeviceBatteryReportSchema,
  type PersonalDeviceReportInput,
  type PersonalDeviceReportResult,
  WatchPairRedeemBodySchema,
} from "@dominevo/types";
import { z } from "zod";
import type { PersonalDeviceHandle } from "../personal-device-ports.js";
import type { WatchPairingService } from "./watch-pairing-service.js";

/** The pair route: `POST /addon/<id>/watch/pair`, public, the grant is in the body only. */
export const WATCH_PAIR_ROUTE_PATH = "/watch/pair";
/** The two watch-only planes, each a prefix under `/addon/<id>/`. */
export const WATCH_CREDENTIAL_PREFIX = "watch/credential";
export const WATCH_REPORT_PREFIX = "watch/report";

const MAX_BODY_BYTES = 16 * 1024;

/** What a watch reports: the battery and whether the app is in front. Never a location. */
export type WatchReportBody = {
  readonly installationId: string;
  readonly at: number;
  readonly battery?: PersonalDeviceBatteryReport | undefined;
  readonly appState?: PersonalDeviceAppState | undefined;
};
export const WatchReportBodySchema: z.ZodType<WatchReportBody> = z.object({
  installationId: z.string().min(1).max(128),
  /** Ms epoch the report was taken on the watch. */
  at: z.number(),
  battery: PersonalDeviceBatteryReportSchema.optional(),
  appState: PersonalDeviceAppStateSchema.optional(),
});

export function pairRoutes(deps: {
  readonly logger: IScopedLogger;
  readonly service: Pick<WatchPairingService, "redeem">;
}): readonly IAddonHttpRoute[] {
  return [
    {
      method: "POST",
      path: WATCH_PAIR_ROUTE_PATH,
      access: "public",
      rateLimit: "auth",
      description:
        "A watch redeems a one-shot pairing grant for a device and a credential of its own.",
      handler: async (request, reply) => {
        reply.header("cache-control", "no-store").type("application/json");
        // Every refusal reads the same, malformed bodies included: no oracle for a grant.
        const body = WatchPairRedeemBodySchema.safeParse(request.body);
        if (!body.success) {
          deps.logger.info("watch pairing refused: malformed body");
          reply.code(401).send({ reason: "invalid" });
          return;
        }
        const outcome = await deps.service.redeem(body.data);
        if (outcome.status === "paired") {
          reply.code(201).send(outcome.result);
          return;
        }
        if (outcome.status === "invalid") {
          reply.code(401).send({ reason: "invalid" });
          return;
        }
        reply.code(500).send({ reason: "failed" });
      },
    },
  ];
}

function answer(
  res: ServerResponse,
  status: number,
  body: Record<string, unknown>,
): void {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json",
    "content-length": String(Buffer.byteLength(text)),
    "cache-control": "no-store",
  });
  res.end(text);
}

function headerOf(req: IncomingMessage, name: string): string | null {
  const raw = req.headers[name];
  const value = Array.isArray(raw) ? raw[0] : raw;
  return value === undefined || value.length === 0 ? null : value;
}

async function jsonBodyOf(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    size += buffer.byteLength;
    if (size > MAX_BODY_BYTES) throw new Error("body too large");
    chunks.push(buffer);
  }
  if (size === 0) return {};
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

export interface WatchPlaneDeps {
  readonly logger: IScopedLogger;
  readonly service: Pick<WatchPairingService, "refresh">;
  handle(deviceId: number): PersonalDeviceHandle | null;
  ownerOf(deviceId: number): Promise<string | null>;
  report(
    input: PersonalDeviceReportInput & {
      readonly caller: { readonly userId: string; readonly isAdmin: false };
    },
  ): Promise<PersonalDeviceReportResult>;
}

interface WatchCaller {
  readonly userId: string;
  readonly deviceId: number;
}

/**
 * The watch behind a request: the hub's gate has verified the credential and written the
 * caller headers; this accepts only a credential bound to a WATCH its owner still owns. A
 * phone's credential reaching these routes is refused `scope`.
 */
async function watchCallerOf(
  req: IncomingMessage,
  deps: WatchPlaneDeps,
): Promise<WatchCaller | null> {
  const rawUser = headerOf(req, CALLER_USER_ID_HEADER);
  const rawBinding = headerOf(req, CALLER_DEVICE_BINDING_HEADER);
  if (rawUser === null || rawBinding === null) return null;
  const deviceId = Number(rawBinding);
  if (!Number.isInteger(deviceId)) return null;
  let userId: string;
  try {
    userId = decodeURIComponent(rawUser);
  } catch {
    return null;
  }
  const handle = deps.handle(deviceId);
  if (userId === "" || handle === null || handle.snapshot().kind !== "watch")
    return null;
  return (await deps.ownerOf(deviceId)) === userId
    ? { userId, deviceId }
    : null;
}

export function createWatchPlaneHandler(
  route: "credential" | "report",
  deps: WatchPlaneDeps,
): DataPlaneHandler {
  return async (req, res) => {
    try {
      if (req.method !== "POST")
        return answer(res, 405, { reason: "method-not-allowed" });
      const caller = await watchCallerOf(req, deps);
      if (caller === null) {
        deps.logger.info("watch route refused: not a watch credential", {
          meta: { route },
        });
        return answer(res, 403, { reason: "scope" });
      }
      const tags = { deviceId: caller.deviceId };
      if (route === "credential") {
        const outcome = await deps.service.refresh(
          caller.deviceId,
          caller.userId,
        );
        if (outcome.status === "refused")
          return answer(res, 403, { reason: "scope" });
        deps.logger.info("watch credential refresh", {
          tags,
          meta: { status: outcome.status },
        });
        return outcome.status === "rotated"
          ? answer(res, 200, {
              rotated: true,
              expiresAt: outcome.credential.expiresAt,
              credential: outcome.credential,
            })
          : answer(res, 200, { rotated: false, expiresAt: outcome.expiresAt });
      }
      let raw: unknown;
      try {
        raw = await jsonBodyOf(req);
      } catch {
        return answer(res, 400, { reason: "bad-request" });
      }
      const body = WatchReportBodySchema.safeParse(raw);
      if (!body.success) return answer(res, 400, { reason: "bad-request" });
      try {
        const result = await deps.report({
          deviceId: caller.deviceId,
          ...body.data,
          caller: { userId: caller.userId, isAdmin: false },
        });
        return answer(res, 200, { ...result });
      } catch (err: unknown) {
        deps.logger.warn("watch report refused", {
          tags,
          meta: { error: err instanceof Error ? err.message : String(err) },
        });
        return answer(res, 409, { reason: "installation-mismatch" });
      }
    } catch (err: unknown) {
      deps.logger.warn("watch route failed", {
        meta: {
          route,
          error: err instanceof Error ? err.message : String(err),
        },
      });
      if (!res.headersSent) answer(res, 500, { reason: "failed" });
    }
  };
}
