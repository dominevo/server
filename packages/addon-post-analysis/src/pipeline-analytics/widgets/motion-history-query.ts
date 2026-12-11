/**
 * The input the motion history chart sends to `getMotionEvents`. The chart
 * buckets by `timestamp` only, so it asks the slim projection: up to 5000 full
 * rows would otherwise carry every episode's regions and per-second timeline
 * (planning#728) on each 15 s poll.
 */
export const MOTION_HISTORY_QUERY_LIMIT = 5000

export interface MotionHistoryQuery {
  readonly since: number
  readonly limit: number
  readonly projection: 'slim'
}

export function motionHistoryQuery(since: number): MotionHistoryQuery {
  return { since, limit: MOTION_HISTORY_QUERY_LIMIT, projection: 'slim' }
}
