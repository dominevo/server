import { describe, expect, it, vi } from 'vitest'
import { assessImageContract } from '../image-contract.js'
import { imageReleaseOf, readNewestImageRelease } from '../image-release.js'

const RELEASE = { version: '0.1.5', serverVersion: '0.1.107' }

describe('assessImageContract', () => {
  it('names both by product version: the image, and the newest one released', () => {
    const verdict = assessImageContract({
      imageVersion: '0.1.1',
      seedVersion: '0.1.60',
      release: RELEASE,
    })
    expect(verdict).toMatchObject({
      state: 'behind-patch',
      imageVersion: '0.1.1',
      contractVersion: '0.1.5',
    })
  })

  it('is in sync on the newest image, however old its baked server is by now', () => {
    // npm has moved on since the image was built: that is no new image (planning#1678).
    const verdict = assessImageContract({
      imageVersion: '0.1.5',
      seedVersion: '0.1.107',
      release: { ...RELEASE, serverVersion: '0.1.107' },
    })
    expect(verdict.state).toBe('in-sync')
  })

  it('tells a release series behind from a patch behind', () => {
    const verdict = assessImageContract({
      imageVersion: '0.1.9',
      seedVersion: null,
      release: { version: '0.2.0', serverVersion: null },
    })
    expect(verdict.state).toBe('behind-series')
  })

  it('claims nothing while the newest release cannot be read', () => {
    const verdict = assessImageContract({
      imageVersion: '0.1.1',
      seedVersion: '0.1.60',
      release: null,
    })
    expect(verdict).toMatchObject({ state: 'unknown', contractVersion: null })
  })

  it('is ahead on an image newer than any release', () => {
    const verdict = assessImageContract({
      imageVersion: '0.1.6',
      seedVersion: null,
      release: RELEASE,
    })
    expect(verdict.state).toBe('ahead')
  })

  describe('an image that does not say its version', () => {
    const of = (seedVersion: string | null, serverVersion: string | null = '0.1.107') =>
      assessImageContract({
        imageVersion: null,
        seedVersion,
        release: { ...RELEASE, serverVersion },
      })

    it('is proved older by its baked server', () => {
      expect(of('0.1.60')).toMatchObject({ state: 'behind-series', imageVersion: null })
    })

    it('proves nothing otherwise, and says nothing', () => {
      expect(of('0.1.107').state).toBe('unknown')
      expect(of('0.1.120').state).toBe('unknown')
      expect(of(null).state).toBe('unknown')
      expect(of('0.1.60', null).state).toBe('unknown')
    })
  })
})

describe('the newest released image', () => {
  const answer = {
    tag_name: 'v0.1.5',
    draft: false,
    prerelease: false,
    body: '## Dominevo\n\nBaked closure: `@dominevo/server@0.1.107` (npm `latest` at build time).',
  }

  it('is read from the release and the notes the workflow writes', () => {
    expect(imageReleaseOf(answer)).toEqual(RELEASE)
  })

  it('is read also when the notes do not name the baked server', () => {
    expect(imageReleaseOf({ ...answer, body: null })).toEqual({
      version: '0.1.5',
      serverVersion: null,
    })
  })

  it.each([
    ['a draft', { ...answer, draft: true }],
    ['a prerelease', { ...answer, prerelease: true }],
    ['another tag', { ...answer, tag_name: 'viewer-v1.2.3' }],
    ['no release', { message: 'Not Found' }],
    ['nothing', null],
  ])('is refused for %s', (_name, wrong) => {
    expect(() => imageReleaseOf(wrong)).toThrow()
  })

  it('throws on a refused read', async () => {
    const refused = vi.fn<typeof fetch>(async () => new Response('{}', { status: 403 }))
    await expect(readNewestImageRelease(refused)).rejects.toThrow('403')
  })
})
