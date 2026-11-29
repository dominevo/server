/**
 * Who asks the settings door for rows, and how much it hands back.
 *
 * `sqlite-settings!data-store-provider.query` was measured at 62 calls/s and
 * 7.9 GB in total on hub-main, and the per-action census (`socketActions`) can
 * only say WHICH method moves the bytes — not which caller, which namespace or
 * which collection. This census keys the `query` traffic the settings door
 * serves by exactly those three, over one window.
 *
 * ## Bounded
 *
 * A key is built from caller-supplied strings, so the map is capped at
 * {@link MAX_SETTINGS_QUERY_KEYS} distinct keys per window. A key past the cap
 * is folded into {@link SETTINGS_QUERY_OVERFLOW}: its traffic is still
 * counted, only its name is lost, and the report says how many calls went
 * there. The map is emptied on every {@link SettingsQueryCensus.drain}, so the
 * bound is also a bound over time.
 *
 * ## What it costs, and what "answer bytes" means
 *
 * The census sits on the door it suspects is overloaded, so it must not add
 * load of its own. Rows are counted on every call (an array length, free).
 * Bytes — the JSON length of the answer, which costs a full serialisation —
 * are measured on a deterministic 1-in-{@link SETTINGS_QUERY_BYTES_SAMPLE_EVERY}
 * sample per key, the first call of a key always included, and reported as an
 * ESTIMATE (`sampled mean x calls`). A value that could not be measured is
 * `null`, never 0 (D393).
 */

/** Distinct (caller, namespace, collection) keys kept per window. */
export const MAX_SETTINGS_QUERY_KEYS = 256

/** The bucket a key past {@link MAX_SETTINGS_QUERY_KEYS} is charged to. */
export const SETTINGS_QUERY_OVERFLOW = '(overflow)'

/** The caller of a call that carried no transport stamp (an in-process call). */
export const SETTINGS_QUERY_UNKNOWN_CALLER = '(in-process)'

/** The namespace of a query that named none. */
export const SETTINGS_QUERY_NO_NAMESPACE = '(none)'

/** Rows named on the line per window. */
export const SETTINGS_QUERY_TOP_N = 5

/** Bytes are measured on every Nth call of a key, the first included. */
export const SETTINGS_QUERY_BYTES_SAMPLE_EVERY = 16

/** One census window, matching the heap-watch census cadence. */
export const SETTINGS_QUERY_CENSUS_WINDOW_MS = 60_000

/** One call, as the door sees it. */
export interface SettingsQueryObservation {
  readonly caller: string | undefined
  readonly namespace: string | undefined
  readonly collection: string
  /** The answer as the engine returned it; the census decides what to measure. */
  readonly answer: unknown
}

/** One key's totals over a window. */
export interface SettingsQueryRow {
  readonly caller: string
  readonly namespace: string
  readonly collection: string
  readonly calls: number
  /** Rows summed over the calls whose answer was an array. */
  readonly rows: number
  /** Calls whose answer was not an array, so carry no row count. */
  readonly rowsUnmeasured: number
  /** ESTIMATE: sampled mean answer size x calls; `null` when no sample measured. */
  readonly answerBytes: number | null
  /** Calls whose bytes were actually measured. */
  readonly sampled: number
}

/** The census over one window. */
export interface SettingsQueryWindow {
  /** Heaviest first by `answerBytes`, then calls, at most the requested N. */
  readonly top: readonly SettingsQueryRow[]
  readonly totalCalls: number
  /** Sum of the per-key estimates (keys with no measurement add nothing). */
  readonly totalBytes: number
  /** Calls whose key was folded into the overflow bucket. */
  readonly overflowCalls: number
  /** Distinct keys kept, overflow bucket excluded. */
  readonly keys: number
}

export interface SettingsQueryCensus {
  record(observation: SettingsQueryObservation): void
  /** The window since the last drain; the counters start again from zero. */
  drain(topN: number): SettingsQueryWindow
}

interface MutableRow {
  caller: string
  namespace: string
  collection: string
  calls: number
  rows: number
  rowsUnmeasured: number
  sampled: number
  sampledBytes: number
}

function estimate(row: MutableRow): number | null {
  return row.sampled === 0 ? null : Math.round((row.sampledBytes / row.sampled) * row.calls)
}

function keyOf(caller: string, namespace: string, collection: string): string {
  return JSON.stringify([caller, namespace, collection])
}

export function createSettingsQueryCensus(
  maxKeys: number = MAX_SETTINGS_QUERY_KEYS,
): SettingsQueryCensus {
  let rows = new Map<string, MutableRow>()
  let overflow: MutableRow | null = null

  const charge = (row: MutableRow, answer: unknown): void => {
    // `calls` before the check: the first call of a key (calls === 0) is sampled.
    const sample = row.calls % SETTINGS_QUERY_BYTES_SAMPLE_EVERY === 0
    row.calls += 1
    if (Array.isArray(answer)) row.rows += answer.length
    else row.rowsUnmeasured += 1
    if (!sample) return
    const bytes = measureAnswer(answer)
    if (bytes === null) return
    row.sampled += 1
    row.sampledBytes += bytes
  }

  return {
    record(observation) {
      const caller = observation.caller ?? SETTINGS_QUERY_UNKNOWN_CALLER
      const namespace = observation.namespace ?? SETTINGS_QUERY_NO_NAMESPACE
      const key = keyOf(caller, namespace, observation.collection)
      const existing = rows.get(key)
      if (existing !== undefined) {
        charge(existing, observation.answer)
        return
      }
      if (rows.size >= maxKeys) {
        overflow ??= {
          caller: SETTINGS_QUERY_OVERFLOW,
          namespace: SETTINGS_QUERY_OVERFLOW,
          collection: SETTINGS_QUERY_OVERFLOW,
          calls: 0,
          rows: 0,
          rowsUnmeasured: 0,
          sampled: 0,
          sampledBytes: 0,
        }
        charge(overflow, observation.answer)
        return
      }
      const fresh: MutableRow = {
        caller,
        namespace,
        collection: observation.collection,
        calls: 0,
        rows: 0,
        rowsUnmeasured: 0,
        sampled: 0,
        sampledBytes: 0,
      }
      rows.set(key, fresh)
      charge(fresh, observation.answer)
    },
    drain(topN) {
      const kept = [...rows.values()]
      const spill = overflow
      rows = new Map()
      overflow = null
      const all = spill === null ? kept : [...kept, spill]
      let totalCalls = 0
      let totalBytes = 0
      for (const row of all) {
        totalCalls += row.calls
        totalBytes += estimate(row) ?? 0
      }
      const top = kept
        .map(
          (row): SettingsQueryRow => ({
            caller: row.caller,
            namespace: row.namespace,
            collection: row.collection,
            calls: row.calls,
            rows: row.rows,
            rowsUnmeasured: row.rowsUnmeasured,
            answerBytes: estimate(row),
            sampled: row.sampled,
          }),
        )
        .toSorted(
          (a, b) =>
            (b.answerBytes ?? -1) - (a.answerBytes ?? -1) ||
            b.calls - a.calls ||
            a.caller.localeCompare(b.caller) ||
            a.collection.localeCompare(b.collection),
        )
        .slice(0, topN)
      return {
        top,
        totalCalls,
        totalBytes,
        overflowCalls: spill?.calls ?? 0,
        keys: kept.length,
      }
    },
  }
}

/** The caller stamp the transport merged into a call's args, if any. */
export function callerOf(input: object): string | undefined {
  const raw: unknown = Reflect.get(input, 'callerAddonId')
  return typeof raw === 'string' && raw.length > 0 ? raw : undefined
}

/** JSON length of an answer, or `null` when it cannot be serialised. */
export function measureAnswer(answer: unknown): number | null {
  try {
    return JSON.stringify(answer)?.length ?? null
  } catch {
    return null
  }
}

/**
 * One log line for a window, or `null` for a window with no calls (a line of
 * nothing is noise). Every field is a number or a short id, never a row.
 */
export function formatSettingsQueryWindow(window: SettingsQueryWindow): string | null {
  if (window.totalCalls === 0) return null
  const top = window.top
    .map(
      (r) =>
        `${r.caller}/${r.namespace}/${r.collection}=${r.calls}x${r.rows}rows` +
        (r.rowsUnmeasured === 0 ? '' : `(${r.rowsUnmeasured} not rows)`) +
        `~${r.answerBytes === null ? 'n/a' : `${Math.round(r.answerBytes / 1024)}kB`}`,
    )
    .join(',')
  return (
    `settings door query census: calls=${window.totalCalls} ` +
    `answerEstimate=${Math.round(window.totalBytes / 1024)}kB ` +
    `(bytes are a sampled estimate, 1 call in ${SETTINGS_QUERY_BYTES_SAMPLE_EVERY} per key, ~ marks one) ` +
    `keys=${window.keys} overflowCalls=${window.overflowCalls} top=${top}`
  )
}
