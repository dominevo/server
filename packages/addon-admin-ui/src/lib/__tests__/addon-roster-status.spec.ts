import { describe, expect, it } from 'vitest'
import { rosterSection, rosterStatus, type RosterItem } from '../addon-roster'
import { normaliseAddon } from '../addon-roster'

function item(extra: Record<string, unknown> = {}): RosterItem {
  const addon = normaliseAddon({
    manifest: { id: 'a', name: 'A', packageName: '@dominevo/addon-a', version: '1.0.0' },
    source: 'installed',
    ...extra,
  })
  if (addon === null) throw new Error('fixture addon did not normalise')
  return { key: 'a', addon }
}

describe('rosterStatus', () => {
  const base = { updating: false, clusterStatus: undefined }

  it('is ok without an update, update with one, updating while a job runs', () => {
    expect(rosterStatus({ ...base, item: item(), update: undefined })).toBe('ok')
    expect(rosterStatus({ ...base, item: item(), update: '1.0.1' })).toBe('update')
    expect(rosterStatus({ ...base, item: item(), update: '1.0.1', updating: true })).toBe(
      'updating',
    )
  })

  it('a failed health beats an offered update', () => {
    const failed = item({ health: { phase: 'failed', inGracePeriod: false } })
    expect(rosterStatus({ ...base, item: failed, update: '1.0.1' })).toBe('error')
  })

  it('a failure inside the boot grace period is not an error yet', () => {
    const grace = item({ health: { phase: 'failed', inGracePeriod: true } })
    expect(rosterStatus({ ...base, item: grace, update: undefined })).toBe('ok')
  })
})

describe('rosterSection', () => {
  it('an offered update lands in Updates available whatever the kind', () => {
    expect(
      rosterSection({ item: item(), hasUpdateOffer: true, integrationAddonIds: new Set(['a']) }),
    ).toBe('updates')
  })

  it('an integration provider is an Integration; others are Services', () => {
    expect(
      rosterSection({ item: item(), hasUpdateOffer: false, integrationAddonIds: new Set(['a']) }),
    ).toBe('integrations')
    expect(
      rosterSection({ item: item(), hasUpdateOffer: false, integrationAddonIds: new Set() }),
    ).toBe('services')
  })

  it('a core addon is System, and an unanswered integration query does not guess', () => {
    const core = item({ source: 'core' })
    expect(rosterSection({ item: core, hasUpdateOffer: false, integrationAddonIds: null })).toBe(
      'system',
    )
  })
})
