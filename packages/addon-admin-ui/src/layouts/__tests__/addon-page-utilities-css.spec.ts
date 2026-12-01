/**
 * A redeploy changes the stylesheet's `?v=<hash>`: the next visit swaps the
 * link instead of keeping the stale one until a full reload (D1116).
 */
import { afterEach, describe, expect, it } from 'vitest'
import { ensureUtilitiesCss, resetUtilitiesCssForTests } from '../addon-page-utilities-css'

const logger = { warn: () => undefined }
const links = () => [...document.head.querySelectorAll('link[data-addon-page-css]')]

describe('ensureUtilitiesCss', () => {
  afterEach(() => resetUtilitiesCssForTests())

  it('reuses the load for the same URL', () => {
    const first = ensureUtilitiesCss('x', '/api/addon-pages/x/u.css?v=1', logger)
    const second = ensureUtilitiesCss('x', '/api/addon-pages/x/u.css?v=1', logger)
    expect(second).toBe(first)
    expect(links()).toHaveLength(1)
  })

  it('replaces the link when the hash changes', async () => {
    const first = ensureUtilitiesCss('x', '/api/addon-pages/x/u.css?v=1', logger)
    links()[0]?.dispatchEvent(new Event('load'))
    await first
    const second = ensureUtilitiesCss('x', '/api/addon-pages/x/u.css?v=2', logger)
    expect(second).not.toBe(first)
    expect(links()).toHaveLength(1)
    expect(links()[0]?.getAttribute('href')).toBe('/api/addon-pages/x/u.css?v=2')
  })
})
