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

  it('keeps a content language that is not a UI locale', async () => {
    const language = new ServerLanguage(
      async () => 'de',
      () => 0,
      recordingLogger(),
    )
    await language.refresh()
    expect(language.current()).toBe('de')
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

  it('an unreadable answer (null) keeps the last language and says so; English only when there was none', async () => {
    const logger = recordingLogger()
    let answer: 'it' | null = 'it'
    const language = new ServerLanguage(
      async () => answer,
      () => 0,
      logger,
    )
    await language.refresh()
    expect(language.current()).toBe('it')
    answer = null
    await language.refresh()
    expect(language.current()).toBe('it')
    expect(logger.lines.some((line) => line.level === 'warn')).toBe(true)
    const never = new ServerLanguage(
      async () => null,
      () => 0,
      recordingLogger(),
    )
    await never.refresh()
    expect(never.current()).toBe('en')
  })
})
