/**
 * tRPC error formatter that serializes CapRouteError diagnostic fields
 * across the server→client boundary.
 *
 * tRPC only carries `error.message` by default. This formatter augments
 * the default shape's `data` block with typed CapRouteError fields so the
 * admin-UI can read `capRouteReason` instead of substring-matching message text.
 *
 * Fields added (all optional — absent when the error is not a CapRouteError):
 *   - `capRouteReason` — 'no-provider' | 'node-offline' | 'cap-unknown' | 'transport-failed'
 *   - `capRouteRejected` — array of `{ kind: string; why: string }` route-rejection descriptors
 *   - `capRouteNodeId` — the target node id, when known
 *
 * The formatter is EXPORTED for unit testing (no side-effects, pure function).
 */
import { CapRouteError, getCatalogRegistry, SERVER_NAMESPACE } from '@dominevo/server/system'
import {
  DEFAULT_CATALOG_LANG,
  FORBIDDEN_MESSAGE_PREFIX,
  interpolate,
  PLACE_DUPLICATE_NAME_CODE,
  PLACE_INVALID_CODE,
  readErrorI18n,
  SPEAKER_BUSY_CODE,
  ALARM_CHANGED_MEANWHILE_CODE,
  ALARM_OUTSIDE_SCHEDULE_CODE,
  type CatalogLang,
  type ErrorI18nPayload,
} from '@dominevo/types'
import type { RejectedRoute } from '@dominevo/server/system'
import type { TRPCError } from '@trpc/server'
import type { DefaultErrorShape } from '@trpc/server/unstable-core-do-not-import'

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** The augmented data block we attach when a CapRouteError is present. */
export interface CapRouteErrorData {
  readonly capRouteReason: string
  readonly capRouteRejected: readonly RejectedRoute[]
  readonly capRouteNodeId?: string
}

export interface AugmentedErrorShape extends DefaultErrorShape {
  readonly data: DefaultErrorShape['data'] &
    Partial<CapRouteErrorData> & {
      /** The stable error code + params (D863), present when the thrown error carried one. */
      readonly i18n?: ErrorI18nPayload
    }
}

// ---------------------------------------------------------------------------
// Type guards
// ---------------------------------------------------------------------------

/** Known CapRouteError reason values — used as a runtime safety rail. */
const KNOWN_REASONS = new Set<string>([
  'no-provider',
  'node-offline',
  'cap-unknown',
  'transport-failed',
])

/** Narrows a plain string to the `CapRouteError['reason']` union. */
function isCapRouteReason(r: string): r is CapRouteError['reason'] {
  return KNOWN_REASONS.has(r)
}

/** Narrows an `unknown` value to `RejectedRoute` by checking structural shape. */
function isRejectedRoute(r: unknown): r is RejectedRoute {
  if (typeof r !== 'object' || r === null) return false
  const kind: unknown = Reflect.get(r, 'kind')
  const why: unknown = Reflect.get(r, 'why')
  return typeof kind === 'string' && typeof why === 'string'
}

// ---------------------------------------------------------------------------
// CapRouteError extraction helpers
// ---------------------------------------------------------------------------

/**
 * Walks the `.cause` chain of an error to find a CapRouteError.
 * Returns the first one found, or null.
 *
 * Detection is dual-mode:
 *   1. `instanceof CapRouteError` — works when the same module is loaded.
 *   2. Duck-type: `name === 'CapRouteError'` + `typeof reason === 'string'`
 *      — robust against module-boundary issues (self-contained addons).
 */
function extractCapRouteError(err: unknown): CapRouteError | null {
  let current: unknown = err
  for (let depth = 0; depth < 8; depth++) {
    if (current === null || current === undefined) return null

    if (current instanceof CapRouteError) {
      return current
    }

    // Duck-type fallback: err.name + err.reason field present
    if (typeof current === 'object' && Reflect.get(current, 'name') === 'CapRouteError') {
      const rawReason: unknown = Reflect.get(current, 'reason')
      if (typeof rawReason === 'string') {
        // Runtime safety: reject unrecognised reason strings so the formatter
        // only promotes values it knows are valid CapRouteError reasons.
        if (!isCapRouteReason(rawReason)) {
          // Unrecognised reason — treat as a non-CapRouteError and keep walking
          const cause: unknown = Reflect.get(current, 'cause')
          if (cause === current) return null
          current = cause
          continue
        }
        const reason: CapRouteError['reason'] = rawReason

        const rawRejected: unknown = Reflect.get(current, 'rejected')
        const rejected: readonly RejectedRoute[] = Array.isArray(rawRejected)
          ? rawRejected.filter(isRejectedRoute)
          : []

        const nodeId: unknown = Reflect.get(current, 'nodeId')
        const message: unknown = Reflect.get(current, 'message')
        const rawCapName: unknown = Reflect.get(current, 'capName')
        const capName: string = typeof rawCapName === 'string' ? rawCapName : '(unknown)'

        // Build a minimal object with the same shape — enough for the formatter.
        const synthetic = Object.assign(
          new CapRouteError(capName, undefined, {
            reason,
            rejected,
            ...(typeof nodeId === 'string' ? { nodeId } : {}),
          }),
          {
            // Override message from the original if available
            message: typeof message === 'string' ? message : '(duck-typed CapRouteError)',
          },
        )
        return synthetic
      }
    }

    // Walk the cause chain
    if (typeof current !== 'object') return null
    const cause: unknown = Reflect.get(current, 'cause')
    if (cause === current) return null // Guard against circular refs
    current = cause
  }
  return null
}

// ---------------------------------------------------------------------------
// Formatter — exported for unit tests
// ---------------------------------------------------------------------------

export interface FormatTrpcErrorOpts {
  readonly error: TRPCError
  readonly shape: DefaultErrorShape
  /** The request context; only `lang` is read (D863). Absent on the mesh. */
  readonly ctx?: { readonly lang?: CatalogLang } | undefined
}

/**
 * Augments the default tRPC error shape with CapRouteError diagnostic fields
 * when the thrown error (or any error in its `.cause` chain) is a CapRouteError.
 * Returns the shape unchanged for all other errors.
 */
export function formatTrpcError(opts: FormatTrpcErrorOpts): AugmentedErrorShape {
  return withErrorI18n(
    opts,
    withRefusedInput(opts, withProviderRefusal(opts, withCapRouteData(opts))),
  )
}

/** JSON-RPC code tRPC uses for FORBIDDEN. */
const FORBIDDEN_RPC_CODE = -32003

/**
 * A provider's refusal of a caller (`forbiddenError`) reaches the hub as a plain Error, often
 * through the UDS hop to a forked addon, so tRPC calls it a 500. The message prefix survives
 * the hop: answer FORBIDDEN for it.
 */
function withProviderRefusal(
  opts: FormatTrpcErrorOpts,
  shape: AugmentedErrorShape,
): AugmentedErrorShape {
  if (opts.error.code !== 'INTERNAL_SERVER_ERROR') return shape
  if (!opts.error.message.startsWith(FORBIDDEN_MESSAGE_PREFIX)) return shape
  return {
    ...shape,
    code: FORBIDDEN_RPC_CODE,
    data: { ...shape.data, code: 'FORBIDDEN', httpStatus: 403 },
  }
}

/** What a coded refusal of the caller's input is answered with instead of a 500. */
interface RefusedInputClass {
  readonly rpcCode: -32009 | -32600
  readonly name: 'CONFLICT' | 'BAD_REQUEST'
  readonly httpStatus: number
}

const CONFLICT_CLASS: RefusedInputClass = { rpcCode: -32009, name: 'CONFLICT', httpStatus: 409 }
const BAD_REQUEST_CLASS: RefusedInputClass = {
  rpcCode: -32600,
  name: 'BAD_REQUEST',
  httpStatus: 400,
}

/** Coded errors a provider throws for something the caller got wrong. Add a code here, not a cast. */
const REFUSED_INPUT_CODES: ReadonlyMap<string, RefusedInputClass> = new Map([
  [PLACE_DUPLICATE_NAME_CODE, CONFLICT_CLASS],
  [PLACE_INVALID_CODE, BAD_REQUEST_CLASS],
  [ALARM_OUTSIDE_SCHEDULE_CODE, CONFLICT_CLASS],
  [ALARM_CHANGED_MEANWHILE_CODE, CONFLICT_CLASS],
  [SPEAKER_BUSY_CODE, CONFLICT_CLASS],
])

/**
 * A provider that refuses the caller's INPUT with a stable code (`userError`) is a 409 / 400
 * carrying the code in `data.i18n`, not a 500 that reads as a server fault.
 */
function withRefusedInput(
  opts: FormatTrpcErrorOpts,
  shape: AugmentedErrorShape,
): AugmentedErrorShape {
  if (opts.error.code !== 'INTERNAL_SERVER_ERROR') return shape
  const coded = readErrorI18n(opts.error)
  const refused = coded === null ? undefined : REFUSED_INPUT_CODES.get(coded.code)
  if (refused === undefined) return shape
  return {
    ...shape,
    code: refused.rpcCode,
    data: { ...shape.data, code: refused.name, httpStatus: refused.httpStatus },
  }
}

/**
 * A coded error (`userError(...)`, D863) gets its response `message` in the
 * request language when the `server` catalog has the code; the code and params
 * stay in `data.i18n` whatever the language. A legacy error (no code), an
 * unknown code and English all pass through with the original message.
 */
function withErrorI18n(opts: FormatTrpcErrorOpts, shape: AugmentedErrorShape): AugmentedErrorShape {
  const coded = readErrorI18n(opts.error)
  if (coded === null) return shape
  const lang = opts.ctx?.lang ?? DEFAULT_CATALOG_LANG
  const text =
    lang === DEFAULT_CATALOG_LANG
      ? undefined
      : getCatalogRegistry().lookup(lang, SERVER_NAMESPACE, coded.code)
  return {
    ...shape,
    ...(text !== undefined ? { message: interpolate(text, coded.params) } : {}),
    data: { ...shape.data, i18n: coded },
  }
}

function withCapRouteData(opts: FormatTrpcErrorOpts): AugmentedErrorShape {
  const { error, shape } = opts

  // extractCapRouteError already walks the full .cause chain, so a single call
  // starting from `error` covers both `error instanceof CapRouteError` and
  // `error.cause` (and deeper nesting). No second call needed.
  const capRouteError = extractCapRouteError(error)
  if (capRouteError === null) {
    return { ...shape, data: { ...shape.data } }
  }

  const extraData: CapRouteErrorData = {
    capRouteReason: capRouteError.reason,
    capRouteRejected: capRouteError.rejected,
    ...(capRouteError.nodeId !== undefined ? { capRouteNodeId: capRouteError.nodeId } : {}),
  }

  return {
    ...shape,
    data: {
      ...shape.data,
      ...extraData,
    },
  }
}
