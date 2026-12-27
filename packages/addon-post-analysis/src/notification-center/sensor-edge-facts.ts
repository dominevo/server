/**
 * What the caller of a sensor door knows about ONE edge that the persisted slice cannot say
 * (planning#1683). It travels beside the `SensorEvent`, never inside its value: the row is what
 * the device reported.
 */
export interface NcSensorEdgeFacts {
  /** The edge tells an opening (or a locking) already told: no `sensorTransition` rule fires on it. */
  readonly repeated?: boolean
}
