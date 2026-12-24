/**
 * How a session's cold start ended: its first decoded frame; the first-frame
 * ceiling giving up with compressed packets having ARRIVED (`no-first-frame`,
 * a decode fault); the GPU lost for good at any point of the session, which is
 * the same node fault and is reported as `no-first-frame` (D1245); or giving up with none having arrived (`no-source-data`, a
 * camera or stream problem the node's judgement ignores).
 */
export type DecodeOutcome = 'first-frame' | 'no-first-frame' | 'no-source-data'
