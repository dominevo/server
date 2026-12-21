/** How a session's cold start ended: its first decoded frame, or the first-frame ceiling gave up. */
export type DecodeOutcome = 'first-frame' | 'no-first-frame'
