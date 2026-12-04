/** A pull streams for a long time and reports failure inside a 200 reply. */
import { describe, expect, it } from 'vitest'
import { parseDockerBody, pullFailure, timeoutFor } from '../docker-client.js'

describe('docker client', () => {
  it('gives an image pull a longer timeout than an ordinary call', () => {
    expect(timeoutFor('/images/create?fromImage=x&tag=1')).toBeGreaterThan(
      timeoutFor('/containers/json'),
    )
    expect(timeoutFor('/containers/json')).toBe(30_000)
  })

  it('reads a streamed body line by line and finds the error line', () => {
    const body = parseDockerBody(
      '{"status":"Pulling"}\n{"error":"denied","errorDetail":{"message":"denied"}}\n',
    )
    expect(pullFailure(body)).toBe('denied')
    expect(
      pullFailure(parseDockerBody('{"status":"Pulling"}\n{"status":"Downloaded"}\n')),
    ).toBeNull()
  })

  it('keeps one JSON document and plain text as they are', () => {
    expect(parseDockerBody('{"Id":"c1"}')).toEqual({ Id: 'c1' })
    expect(parseDockerBody('boom')).toBe('boom')
    expect(parseDockerBody('')).toBeNull()
  })
})
