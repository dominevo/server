import { describe, expect, it } from 'vitest'

import { type ListedToken, tokensLosingStills } from '../hub/tokens-losing-stills.js'

const token = (
  id: string,
  scopes: readonly unknown[],
  extra: Partial<ListedToken> = {},
): ListedToken => ({
  id,
  subjectId: 'u',
  label: id,
  scopes,
  expiresAt: null,
  revokedAt: null,
  lastUsedAt: null,
  ...extra,
})

describe('tokensLosingStills', () => {
  const snapshot = { type: 'capability', target: 'snapshot', access: ['view'] }
  const live = { type: 'capability', target: 'webrtc-session', access: ['create'] }

  it('lists a token that holds snapshot and not live view', () => {
    const rows = tokensLosingStills([token('a', [snapshot])], 1000)
    expect(rows.map((r) => r.id)).toEqual(['a'])
  })

  it('leaves a token alone that also holds live view, or everything', () => {
    expect(tokensLosingStills([token('b', [snapshot, live]), token('c', ['*'])], 1000)).toEqual([])
  })

  it("does not list a phone's push credential: its live-view reach is its owner's", () => {
    const push = token('push', [{ type: 'device-extension' }, snapshot], {
      label: 'push device 6608',
    })
    expect(tokensLosingStills([push], 1000)).toEqual([])
  })

  it('reads the addon grant as snapshot reach, and ignores tokens with neither', () => {
    const rows = tokensLosingStills(
      [token('d', [{ type: 'addon', target: 'snapshot', access: ['view'] }]), token('e', [live])],
      1000,
    )
    expect(rows.map((r) => r.id)).toEqual(['d'])
  })

  it('reports a revoked or expired token with its state instead of hiding it', () => {
    const rows = tokensLosingStills(
      [
        token('f', [snapshot], { revokedAt: 5 }),
        token('g', [snapshot], { expiresAt: 10 }),
        token('h', [snapshot], { expiresAt: 5000 }),
      ],
      1000,
    )
    expect(rows.map((r) => r.state)).toEqual(['revoked', 'expired', 'live'])
  })
})
