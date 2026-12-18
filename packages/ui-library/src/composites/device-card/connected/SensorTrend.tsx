import type { HeroMeasurementReading } from "@dominevo/types";
import { type ReactElement, useMemo } from "react";
import { Sparkline, type SparklinePoint } from "../../charts/Sparkline";
import { HISTORY_WINDOW_MS } from "../../device-history/history-window";
import { useHistoryReads } from "../../device-history/use-device-history";
import { preferenceForQuantity } from "../../../lib/unit-preferences";
import type { CardTone } from "../shell/model";
import { useUnitPreferences } from "../../../contexts/unit-preferences";

const MINUTE_MS = 60_000;

/** The fewest points a trend line is drawn from: one point is not a trend. */
export const TREND_MIN_POINTS = 2;

/** The plot's height; the scene it sits in is at least this tall under the value. */
const TREND_HEIGHT = 56;

export interface SensorTrendProps {
  readonly deviceId: number;
  /** The history series (`cap:<cap>.<field>`). */
  readonly historyKey: string;
  readonly label: string;
  /** The series is in this reading's base unit; the tooltip converts it like the value. */
  readonly reading: HeroMeasurementReading;
  /** The scene's own tone: the area wears the colour of the state label. */
  readonly tone: CardTone;
}

/**
 * The last day of a sensor's reading as the floor of its scene: an area under a
 * line, no axes, full width, behind the value. The parent is `relative`; the value
 * is drawn above it. Nothing until the read answers with a line.
 */
export function SensorTrend({
  deviceId,
  historyKey,
  label,
  reading,
  tone,
}: SensorTrendProps): ReactElement | null {
  const window = useMemo(() => {
    const to = Math.ceil(Date.now() / MINUTE_MS) * MINUTE_MS;
    return { from: to - HISTORY_WINDOW_MS["24h"], to };
  }, []);
  const items = useMemo(
    () => [{ deviceId, key: historyKey }],
    [deviceId, historyKey],
  );
  const reads = useHistoryReads(items, window, false);
  if (reads.status !== "ok") return null;
  const entry = [...reads.data.current.values()][0];
  if (entry === undefined || !entry.ok) return null;
  const points: SparklinePoint[] = (entry.result.series[0]?.points ?? []).map(
    (p) => ({
      x: p.t,
      v: p.mean ?? p.last,
    }),
  );
  if (points.filter((p) => p.v !== null).length < TREND_MIN_POINTS) return null;
  return (
    <SensorTrendView
      points={points}
      label={label}
      quantity={reading.quantity}
      tone={tone}
    />
  );
}

export interface SensorTrendViewProps {
  readonly points: readonly SparklinePoint[];
  readonly label: string;
  readonly quantity: HeroMeasurementReading["quantity"];
  readonly tone: CardTone;
}

const TONE_TOKEN = {
  primary: "primary",
  info: "info",
  warning: "warning",
  success: "success",
  danger: "danger",
  muted: "foreground-muted",
} as const satisfies Record<CardTone, string>;

/** The scene floor itself: the plot with no data fetching (the fixtures draw it directly). */
export function SensorTrendView({
  points,
  label,
  quantity,
  tone,
}: SensorTrendViewProps): ReactElement {
  const unitPreferences = useUnitPreferences();
  return (
    <div data-testid="dc-sensor-trend" className="absolute inset-x-0 bottom-0">
      <Sparkline
        points={points}
        ariaLabel={label}
        token={TONE_TOKEN[tone]}
        quantity={quantity}
        displayPreference={preferenceForQuantity(unitPreferences, quantity)}
        zeroBased={false}
        xIsTime
        area
        height={TREND_HEIGHT}
        widthClassName="w-full"
        className="block"
      />
    </div>
  );
}
