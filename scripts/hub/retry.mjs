// Which failed hub calls hub.mjs may send again. Pure, so a spec can pin it.

/** The connection failed before any byte of the request left this machine. */
const NOT_SENT_CODES = new Set([
  'ECONNREFUSED',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EHOSTUNREACH',
  'ENETUNREACH',
])

function errorCode(err) {
  if (typeof err !== 'object' || err === null) return undefined
  if ('code' in err && typeof err.code === 'string') return err.code
  if ('cause' in err) return errorCode(err.cause)
  return undefined
}

/**
 * A query (GET) is safe to repeat after any transient failure. A mutation (POST)
 * is repeated only when the connection never opened: after a timeout, a reset or
 * a body that went out, the hub may be running it, and a second send runs it again.
 */
export function isRetryable(method, err) {
  if (!(err instanceof Error)) return false
  // A TLS explanation or an oversized response is not transient.
  if (err.message.startsWith('TLS verification') || err.message.includes('response larger than')) {
    return false
  }
  if (method === 'GET') return true
  const code = errorCode(err)
  return code !== undefined && NOT_SENT_CODES.has(code)
}
