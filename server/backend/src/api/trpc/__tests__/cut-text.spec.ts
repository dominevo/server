import { describe, expect, it } from 'vitest'
import { cutText, loggedPathAndMessage, MAX_PATH_CHARS } from '../cut-text.js'

describe('what the log says of a failed call', () => {
  it('leaves a real path and its message as they are', () => {
    expect(loggedPathAndMessage('camera.list', 'refused camera.list')).toEqual({
      path: 'camera.list',
      message: 'refused camera.list',
    })
    expect(loggedPathAndMessage(undefined, 'refused')).toEqual({ path: '?', message: 'refused' })
  })

  it('cuts a path that is none, in the message as well', () => {
    const path = 'x'.repeat(100_000)
    const logged = loggedPathAndMessage(path, `No procedure found on path "${path}"`)
    expect(logged.path).toBe(`${'x'.repeat(MAX_PATH_CHARS)}~`)
    expect(logged.message).toBe(`No procedure found on path "${logged.path}"`)
  })

  it('keeps every character it does not cut', () => {
    expect(cutText('\u00e8\ud83d\ude00abc', 4)).toBe('\u00e8\ud83d\ude00a')
  })
})
