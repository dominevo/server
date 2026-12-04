/**
 * The WatchDog alarm keys a reset may clear. Its own module so a client (the viewer app) can ask
 * "may this gateway fault be reset" without bundling the fault mapping and the framework behind it;
 * `WATCHDOG_FAULTS` (homematic-fault-mapping) is specced to carry exactly these keys.
 */
export const WATCHDOG_KEYS = [
  'hb-rf-eth-connection',
  'low-voltage',
  'rfd-restart',
  'regahss-restart',
  'no-internet',
  'unclean-shutdown',
] as const

export function isWatchdogAlarmKey(key: string): boolean {
  return WATCHDOG_KEYS.some((known) => known === key)
}
