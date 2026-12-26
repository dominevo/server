/**
 * The energy summaries are readable as soon as the addon has booted (planning#1504): their store is
 * read at boot, not at the first reload tick 30 s later. A store that was never read refuses to
 * answer a list, so without that read the Rules page would show an error after every restart.
 */
import { describe, expect, it } from 'vitest'
import { bootAnalytics } from './boot-analytics.js'

describe('the rules the notification centre offers, right after boot', () => {
  it('are answered before any reload tick', async () => {
    const booted = await bootAnalytics(101, async () => null)
    const registration = booted.init?.providers?.find(
      (candidate) => candidate.capability.name === 'notification-source',
    )
    if (registration === undefined) throw new Error('notification-source is not registered')
    const listRules: unknown = Reflect.get(registration.provider, 'listRules')
    if (typeof listRules !== 'function') throw new Error('no listRules')
    expect(await listRules({ locale: 'en' })).toEqual({ rules: [] })
    await booted.addon.shutdown()
  }, 20_000)
})
