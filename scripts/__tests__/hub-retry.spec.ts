import { describe, expect, it } from 'vitest'
// @ts-expect-error -- plain .mjs helper without declarations
import { isRetryable } from '../hub/retry.mjs'

function netError(code: string): Error {
  return Object.assign(new Error(`connect ${code}`), { code })
}

describe('hub.mjs isRetryable', () => {
  const timeout = new Error('hub request to hub:4443 timed out after 180000ms')

  it('never re-sends a POST after a client timeout', () => {
    expect(isRetryable('POST', timeout)).toBe(false)
  })
  it('never re-sends a POST after a reset', () => {
    expect(isRetryable('POST', netError('ECONNRESET'))).toBe(false)
  })
  it('re-sends a POST only when the connection failed before the request was sent', () => {
    expect(isRetryable('POST', netError('ECONNREFUSED'))).toBe(true)
    expect(isRetryable('POST', netError('ENOTFOUND'))).toBe(true)
    expect(isRetryable('POST', new Error('wrapped', { cause: netError('ECONNREFUSED') }))).toBe(
      true,
    )
  })
  it('re-sends a GET after a timeout, but not a TLS or oversize failure', () => {
    expect(isRetryable('GET', timeout)).toBe(true)
    expect(isRetryable('GET', new Error('TLS verification failed'))).toBe(false)
    expect(isRetryable('GET', new Error('response larger than 5 bytes'))).toBe(false)
  })
})
