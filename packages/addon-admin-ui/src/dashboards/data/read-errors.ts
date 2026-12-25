/** A failed read of the dashboards: which failure it is, and how often it is asked again. */

/** The hub answers this from every read and write while it does not know its devices yet. */
export const DASHBOARDS_NOT_READY = 'system.dashboards-not-ready'

const RETRIES = 3
const FIRST_DELAY_MS = 1_000

export function fieldOf(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null ? Reflect.get(value, key) : undefined
}

export function isNotReady(error: unknown): boolean {
  return fieldOf(fieldOf(fieldOf(error, 'data'), 'i18n'), 'code') === DASHBOARDS_NOT_READY
}

/** The options of a read: only "not ready" is asked again on its own, a few times, further apart. */
export const NOT_READY_RETRY = {
  retry: (failures: number, error: Error): boolean => failures < RETRIES && isNotReady(error),
  retryDelay: (failures: number): number => FIRST_DELAY_MS * 2 ** failures,
} as const
