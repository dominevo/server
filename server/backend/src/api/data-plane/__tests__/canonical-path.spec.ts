import { describe, expect, it } from 'vitest'
import { canonicalizeDataPlanePath, rawAddonSubPath } from '../canonical-path.js'

describe('canonicalizeDataPlanePath', () => {
  const refused: ReadonlyArray<readonly [string, string, string]> = [
    ['raw dot-dot', 'pub/../admin/x', 'dot-segment'],
    ['raw dot', 'pub/./x', 'dot-segment'],
    ['encoded dot-dot', 'pub/%2e%2e/admin', 'dot-segment'],
    ['mixed-case encoded dot-dot', 'pub/%2E./admin', 'dot-segment'],
    ['double-encoded dot-dot', 'pub/%252e%252e/admin', 'dot-segment'],
    ['encoded slash', 'pub/a%2fb', 'encoded-separator'],
    ['encoded slash upper', 'pub/a%2Fb', 'encoded-separator'],
    ['double-encoded slash', 'pub/a%252fb', 'encoded-separator'],
    ['encoded backslash', 'pub/a%5cb', 'backslash'],
    ['raw backslash', 'pub\\..\\admin', 'backslash'],
    ['double-encoded backslash', 'pub/a%255cb', 'backslash'],
    ['raw NUL', 'pub/a\0b', 'nul'],
    ['encoded NUL', 'pub/a%00b', 'nul'],
    ['malformed escape', 'pub/%zz', 'malformed-encoding'],
  ]
  it.each(refused)('refuses %s', (_name, raw, reason) => {
    expect(canonicalizeDataPlanePath(raw)).toEqual({ ok: false, reason })
  })

  it('keeps a legit path with encoded spaces and forwards the same bytes', () => {
    const r = canonicalizeDataPlanePath('pub/my%20file.m3u8')
    expect(r).toEqual({ ok: true, subPath: 'pub/my file.m3u8', forwardPath: 'pub/my%20file.m3u8' })
  })

  it('accepts dots inside a name', () => {
    expect(canonicalizeDataPlanePath('pub/..hidden/a.b/...').ok).toBe(true)
  })
})

describe('rawAddonSubPath', () => {
  it('takes the raw path after the addon id, without the query', () => {
    expect(rawAddonSubPath('/addon/a1/pub/x%2fy?token=s&z=1')).toBe('pub/x%2fy')
  })
})
