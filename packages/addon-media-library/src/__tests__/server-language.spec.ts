import { describe, expect, it, vi } from 'vitest'
import { SERVER_LANGUAGE_REFRESH_MS, ServerLanguage } from '../server-language.js'
import { recordingLogger } from './helpers.js'

describe('ServerLanguage', () => {
  it('answers English until the system has answered, then what it said', async () => {
    const logger = recordingLogger()
    const language = new ServerLanguage(
      async () => 'it',
      () => 0,
      logger,
    )
    expect(language.current()).toBe('en')
    await language.refresh()
    expect(language.current()).toBe('it')
  })

  it('a failed read keeps English, says so, and is not asked again on every read', async () => {
    const logger = recordingLogger()
    let now = 0
    const read = vi.fn(async () => {
      throw new Error('system down')
    })
    const language = new ServerLanguage(read, () => now, logger)
    await language.refresh()
    expect(language.current()).toBe('en')
    expect(language.current()).toBe('en')
    expect(read).toHaveBeenCalledTimes(1)
    expect(logger.lines.some((line) => line.level === 'warn')).toBe(true)
    now += SERVER_LANGUAGE_REFRESH_MS
    language.current()
    expect(read).toHaveBeenCalledTimes(2)
  })

  it('a read never waits for the refresh it starts, and a failed refresh keeps the last answer', async () => {
    const logger = recordingLogger()
    let now = 0
    let fail = false
    const language = new ServerLanguage(
      async () => {
        if (fail) throw new Error('down')
        return 'it'
      },
      () => now,
      logger,
    )
    await language.refresh()
    fail = true
    now += SERVER_LANGUAGE_REFRESH_MS
    expect(language.current()).toBe('it')
    await language.refresh()
    expect(language.current()).toBe('it')
  })
})
