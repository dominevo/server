/** A write or an action as DATA: the platform's `execute` turns it into a client call. */
export interface CapCall {
  readonly cap: string
  readonly method: string
  readonly input: Readonly<Record<string, unknown>>
}

/** One settled result per call, in order — the shape of `Promise.allSettled`. */
export type CapCallResults = readonly PromiseSettledResult<unknown>[]

/** Runs calls in order and reports each one's outcome; never rejects for a call's own failure. */
export type ExecuteCalls = (calls: readonly CapCall[]) => Promise<CapCallResults>

export function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function reasonText(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason)
}
