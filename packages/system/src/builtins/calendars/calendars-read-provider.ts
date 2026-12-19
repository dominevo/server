/**
 * `calendars-read` (planning#1364): the two reads of the `calendars` aggregator, for a person.
 * Who may call is the `calendars.view` feature, decided by the router before this runs; this
 * provider only bounds the window and delegates.
 */
import {
  CALENDARS_READ_MAX_RANGE_DAYS,
  CALENDARS_READ_RANGE_ERROR_CODE,
  type ICalendarsProvider,
  type ICalendarsReadProvider,
  type IScopedLogger,
} from "@dominevo/types";

const DAY_MS = 86_400_000;

/** A window the read refuses: wider than the limit, or not a forward range. */
export class CalendarRangeError extends Error {
  readonly code: typeof CALENDARS_READ_RANGE_ERROR_CODE =
    CALENDARS_READ_RANGE_ERROR_CODE;
  constructor(reason: string) {
    super(`${CALENDARS_READ_RANGE_ERROR_CODE}: ${reason}`);
    this.name = "CalendarRangeError";
  }
}

export function createCalendarsReadProvider(
  calendars: Pick<ICalendarsProvider, "listCalendars" | "listEvents">,
  logger: IScopedLogger,
): ICalendarsReadProvider {
  return {
    listCalendars: async () => calendars.listCalendars(),
    listEvents: async (input) => {
      if (!Number.isFinite(input.startMs) || !Number.isFinite(input.endMs)) {
        logger.warn("calendars-read listEvents refused: window is not finite", {
          meta: { startMs: input.startMs, endMs: input.endMs },
        });
        throw new CalendarRangeError(
          "startMs and endMs must be finite numbers",
        );
      }
      const spanMs = input.endMs - input.startMs;
      if (
        input.startMs < 0 ||
        spanMs < 0 ||
        spanMs > CALENDARS_READ_MAX_RANGE_DAYS * DAY_MS
      ) {
        logger.warn("calendars-read listEvents refused: window out of range", {
          meta: { startMs: input.startMs, endMs: input.endMs },
        });
        throw new CalendarRangeError(
          input.startMs < 0
            ? "startMs is before the epoch"
            : spanMs < 0
              ? "endMs is before startMs"
              : `the window is ${Math.ceil(spanMs / DAY_MS)} days, the limit is ${CALENDARS_READ_MAX_RANGE_DAYS} days`,
        );
      }
      return calendars.listEvents(input);
    },
  };
}
