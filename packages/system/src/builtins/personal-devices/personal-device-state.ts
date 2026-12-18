import {
  type BatteryStatus,
  type LocationStatus,
  type NetworkLinkStatus,
  type PersonalDeviceBatteryReport,
  type PersonalDeviceLocationReport,
  type PersonalDeviceNetworkReport,
  type PersonalDeviceReadings,
  type PersonalDeviceReportInput,
  locationFix,
} from "@dominevo/types";
import type { PersonalReadingKind } from "./config.js";

/** What a location report did to the stored fix. */
export type LocationOutcome =
  | { readonly kind: "applied"; readonly status: LocationStatus }
  | {
      readonly kind: "stale";
      readonly storedFixAt: number;
      readonly reportedFixAt: number;
    }
  | {
      readonly kind: "future";
      readonly reportedFixAt: number;
      readonly hubNow: number;
    };

/** A fix this far ahead of the hub clock comes from a wrong phone clock and is not trusted. */
export const PERSONAL_DEVICE_MAX_FIX_FUTURE_MS: number = 5 * 60 * 1000;

/**
 * Fold one reported fix into the location slice. A fix OLDER than the stored one is not
 * applied (a phone can deliver its fixes late and out of order): a reader who moved the device
 * back in time would draw a person walking backwards. An equal `fixAt` is the same fix again
 * and is applied. The slice never carries a fake fix (D393).
 */
export function applyLocationReport(
  report: PersonalDeviceLocationReport,
  previous: LocationStatus | undefined,
  now: number,
): LocationOutcome {
  // A fix dated in the future would pin the stored time there and make every true fix "older".
  if (report.fixAt > now + PERSONAL_DEVICE_MAX_FIX_FUTURE_MS) {
    return { kind: "future", reportedFixAt: report.fixAt, hubNow: now };
  }
  const storedFixAt = previous?.fixAt ?? null;
  if (storedFixAt !== null && report.fixAt < storedFixAt) {
    return { kind: "stale", storedFixAt, reportedFixAt: report.fixAt };
  }
  return {
    kind: "applied",
    status: locationFix({
      latitude: report.latitude,
      longitude: report.longitude,
      accuracy: report.accuracy ?? null,
      heading: report.heading ?? null,
      speed: report.speed ?? null,
      fixAt: report.fixAt,
      now,
    }),
  };
}

/** A batch of fixes judged against the stored one, oldest first. */
export interface LocationBatchPlan {
  /** The fixes to apply, ascending by `fixAt`; the last is the current position. */
  readonly applied: readonly LocationStatus[];
  readonly stale: number;
  readonly future: number;
  /** The phone's array was not in ascending `fixAt` order and was sorted here. */
  readonly sorted: boolean;
}

/**
 * Judge a batch: sort it by `fixAt` (stable, so equal times keep the phone's order), then fold the
 * fixes one by one with {@link applyLocationReport}, each against the newest one kept so far.
 * A fix older than the stored one, or dated ahead of the hub clock, is counted and left out.
 */
export function planLocationBatch(
  locations: readonly PersonalDeviceLocationReport[],
  previous: LocationStatus | undefined,
  now: number,
): LocationBatchPlan {
  const ordered = [...locations].sort((a, b) => a.fixAt - b.fixAt);
  const sorted = ordered.some((fix, i) => fix !== locations[i]);
  const applied: LocationStatus[] = [];
  let stale = 0;
  let future = 0;
  let newest = previous;
  for (const report of ordered) {
    const outcome = applyLocationReport(report, newest, now);
    if (outcome.kind === "stale") stale += 1;
    else if (outcome.kind === "future") future += 1;
    else {
      applied.push(outcome.status);
      newest = outcome.status;
    }
  }
  return { applied, stale, future, sorted };
}

/** Battery slice from a report. A phone on its charger is `dc`; off it is `none` (D393: reported). */
export function batteryStatusOf(
  report: PersonalDeviceBatteryReport,
  now: number,
): BatteryStatus {
  return {
    level: report.level,
    charging: report.charging ? "dc" : "none",
    sleeping: false,
    lastUpdated: now,
  };
}

/**
 * Network-link slice from a report. `none` is a link the phone reported as absent, which the
 * slice says as `linkUp: false`; the type stays `unknown` because the cap has no "no link" type.
 * An SSID is kept only for wifi.
 */
export function networkLinkStatusOf(
  report: PersonalDeviceNetworkReport,
  now: number,
): NetworkLinkStatus {
  if (report.type === "none") {
    return { type: "unknown", signal: null, linkUp: false, lastUpdated: now };
  }
  return {
    type: report.type,
    signal: null,
    linkUp: true,
    ...(report.type === "wifi" && report.ssid !== undefined
      ? { ssid: report.ssid }
      : {}),
    lastUpdated: now,
  };
}

/** The optional readings a report carries, in a stable order. */
export function readingsCarriedBy(
  report: PersonalDeviceReportInput,
): readonly PersonalReadingKind[] {
  const carried: PersonalReadingKind[] = [];
  if (report.appState !== undefined) carried.push("appState");
  const readings: PersonalDeviceReadings = report.readings ?? {};
  if (readings.steps !== undefined) carried.push("steps");
  if (readings.freeStorage !== undefined) carried.push("freeStorage");
  if (readings.pressure !== undefined) carried.push("pressure");
  if (readings.ambientLight !== undefined) carried.push("ambientLight");
  return carried;
}

/** The readings in `carried` not yet in `seen`: the children the first report that has them creates. */
export function newReadings(
  seen: readonly PersonalReadingKind[],
  carried: readonly PersonalReadingKind[],
): readonly PersonalReadingKind[] {
  return carried.filter((kind) => !seen.includes(kind));
}

/** The value a report carries for one reading; undefined when it carries none. */
export function readingValue(
  report: PersonalDeviceReportInput,
  kind: PersonalReadingKind,
): string | number | undefined {
  switch (kind) {
    case "appState":
      return report.appState;
    case "steps":
      return report.readings?.steps;
    case "freeStorage":
      return report.readings?.freeStorage;
    case "pressure":
      return report.readings?.pressure;
    case "ambientLight":
      return report.readings?.ambientLight;
  }
}
