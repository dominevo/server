import type { NcLockCommandBy } from './lock-opener.js'

/**
 * What the caller of a sensor door knows about ONE edge that the persisted slice cannot say
 * (planning#1683). It travels beside the `SensorEvent`, never inside its value: the row is what
 * the device reported.
 */
export interface NcSensorEdgeFacts {
  /** The edge tells an opening (or a locking) already told: no `sensorTransition` rule fires on it. */
  readonly repeated?: boolean
  /**
   * A lock's locking, handed over AFTER an opening that followed it: the lock is open. No rule is
   * judged on it and the alarm does not take it for the state of the lock; its row stays.
   */
  readonly overtaken?: boolean
  /**
   * The search for the one command sent through the hub that explains a lock's opening. Still
   * running when the edge arrives: no door, no rule and no alarm may await it, only the text of
   * a notification (`lock-opener-wait.ts`).
   */
  readonly lockCommandBy?: Promise<NcLockCommandBy | null>
}
