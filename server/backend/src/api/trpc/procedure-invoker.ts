/** One procedure of a tRPC caller by its dotted path, for the callers that learn it at run time. */

/** A callable resolved off a tRPC caller by its dotted path. */
export type ProcedureInvoker = (input: unknown) => Promise<unknown>

/**
 * Navigate the decorated caller record (a recursive proxy) to the
 * procedure function at `path`. Every node on the proxy is callable,
 * so navigation uses `Reflect.get` across both objects and functions.
 */
export function resolveInvoker(caller: unknown, path: string): ProcedureInvoker | null {
  let node: unknown = caller
  for (const segment of path.split('.')) {
    if (node === null || (typeof node !== 'object' && typeof node !== 'function')) return null
    // Documented boundary: `node` is an object or function past the
    // guard above; `Reflect.get` is typed for `object` targets.
    node = Reflect.get(node as object, segment)
  }
  return typeof node === 'function' ? (node as ProcedureInvoker) : null
}
