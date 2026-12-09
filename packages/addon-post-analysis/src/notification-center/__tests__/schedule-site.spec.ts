import type { IScopedLogger, SiteReading } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { ScheduleSiteCache } from '../schedule-site.js'

const logger: IScopedLogger = {
  debug: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  child: () => logger,
  withTags: () => logger,
}

const BERLIN: SiteReading = {
  location: { latitude: 52.52, longitude: 13.405 },
  timeZone: 'Europe/Berlin',
}

describe('ScheduleSiteCache', () => {
  it('has no site before the first read and without a reader', async () => {
    expect(new ScheduleSiteCache(async () => BERLIN, logger).current()).toBeUndefined()
    const none = new ScheduleSiteCache(undefined, logger)
    await none.refresh()
    expect(none.current()).toBeUndefined()
  })

  it('holds the site after a read', async () => {
    const cache = new ScheduleSiteCache(async () => BERLIN, logger)
    await cache.refresh()
    expect(cache.current()).toEqual({ lat: 52.52, lon: 13.405, timeZone: 'Europe/Berlin' })
  })

  it('a site with no location is no site (clock fallback)', async () => {
    const cache = new ScheduleSiteCache(
      async () => ({ location: null, timeZone: 'Europe/Berlin' }),
      logger,
    )
    await cache.refresh()
    expect(cache.current()).toBeUndefined()
  })

  it('refreshWithin returns at the bound while a slow read still lands afterwards', async () => {
    let release: (reading: SiteReading) => void = () => {}
    const cache = new ScheduleSiteCache(
      () => new Promise<SiteReading>((resolve) => (release = resolve)),
      logger,
    )
    await cache.refreshWithin(5)
    expect(cache.current()).toBeUndefined()
    release(BERLIN)
    await vi.waitFor(() => expect(cache.current()?.timeZone).toBe('Europe/Berlin'))
  })

  it('refreshWithin holds the site of a prompt read', async () => {
    const cache = new ScheduleSiteCache(async () => BERLIN, logger)
    await cache.refreshWithin(1000)
    expect(cache.current()?.timeZone).toBe('Europe/Berlin')
  })

  it('a failed read keeps the last good site (D49)', async () => {
    let fail = false
    const cache = new ScheduleSiteCache(async () => {
      if (fail) throw new Error('boom')
      return BERLIN
    }, logger)
    await cache.refresh()
    fail = true
    await cache.refresh()
    expect(cache.current()?.timeZone).toBe('Europe/Berlin')
  })
})
