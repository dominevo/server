import { describe, expect, it } from 'vitest'
import {
  classifyConflictFile,
  classifyConflicts,
  mergeChangelogConflict,
  // @ts-expect-error plain .mjs script, no declaration file
} from '../lib/rebase-generated.mjs'

describe('rebase conflict classifier', () => {
  it.each([
    ['packages/types/src/generated/method-access-map.ts', 'generated'],
    ['docs/reference/capabilities.md', 'generated'],
    ['packages/cli/src/api-catalogue/api-catalogue.snapshot.json', 'generated'],
    ['CHANGELOG.md', 'changelog'],
    ['packages/types/CHANGELOG.md', 'changelog'],
    ['packages/types/src/capabilities/device.cap.ts', 'manual'],
    ['packages/types/src/generated-by-hand.ts', 'manual'],
    ['docs/architecture/update-and-release.md', 'manual'],
    ['packages/cli/src/api-catalogue/provider.ts', 'manual'],
  ])('%s -> %s', (file, kind) => {
    expect(classifyConflictFile(file)).toBe(kind)
  })

  it('names the files only a person can resolve', () => {
    const r = classifyConflicts([
      'docs/reference/api.md',
      'server/backend/src/main.ts',
      'CHANGELOG.md',
    ])
    expect(r.manual).toEqual(['server/backend/src/main.ts'])
    expect(r.generated).toEqual(['docs/reference/api.md'])
    expect(r.changelog).toEqual(['CHANGELOG.md'])
  })
})

describe('changelog conflict union', () => {
  const head = '# Changelog\n\n## [Unreleased]\n\n'
  const tail = '## [1.0.0] - 2026-01-01\n\n### Added\n\n- old\n'

  it('keeps both sides bullets, per section, without duplicates', () => {
    const text =
      head +
      '<<<<<<< HEAD\n### Changed\n\n- upstream\n- shared\n\n### Fixed\n\n- up fix\n=======\n### Changed\n\n- mine\n- shared\n>>>>>>> abc (msg)\n\n' +
      tail
    const merged = mergeChangelogConflict(text) as string
    expect(merged).not.toMatch(/<<<<<<<|=======|>>>>>>>/)
    const changed = merged.slice(merged.indexOf('### Changed'), merged.indexOf('### Fixed'))
    expect(changed).toContain('- upstream')
    expect(changed).toContain('- mine')
    expect(merged.match(/- shared/g)).toHaveLength(1)
    expect(merged.indexOf('- mine')).toBeLessThan(merged.indexOf('### Fixed'))
    expect(merged).toContain(tail)
  })

  it('refuses a hunk inside a released section', () => {
    const text =
      head + '- x\n\n## [1.0.0] - 2026-01-01\n\n<<<<<<< HEAD\n- a\n=======\n- b\n>>>>>>> c\n'
    expect(mergeChangelogConflict(text)).toBeNull()
  })

  it('refuses unclosed markers', () => {
    expect(mergeChangelogConflict(head + '<<<<<<< HEAD\n- a\n=======\n- b\n')).toBeNull()
  })

  it('handles diff3 base sections', () => {
    const text = head + '<<<<<<< HEAD\n- a\n||||||| base\n- old\n=======\n- b\n>>>>>>> c\n\n' + tail
    const merged = mergeChangelogConflict(text) as string
    expect(merged).toContain('- a')
    expect(merged).toContain('- b')
    expect(merged.slice(0, merged.indexOf('## [1.0.0]'))).not.toContain('- old')
  })

  it('keeps a bullet upstream moved into a release dropped (the publish bot), keeps mine', () => {
    const text =
      head +
      '<<<<<<< HEAD\n### Changed\n\n||||||| base\n### Changed\n\n- A\n=======\n### Changed\n\n- A\n- B\n>>>>>>> c\n\n' +
      tail
    const merged = mergeChangelogConflict(text) as string
    const unreleased = merged.slice(0, merged.indexOf('## [1.0.0]'))
    expect(unreleased).toContain('- B')
    expect(unreleased).not.toContain('- A')
  })

  it('refuses a hunk that spans a release heading', () => {
    const text =
      head +
      '<<<<<<< HEAD\n## [1.1.0] - 2026-02-01\n\n### Changed\n\n- A\n||||||| base\n### Changed\n\n- A\n=======\n### Changed\n\n- A\n- B\n>>>>>>> c\n' +
      tail
    expect(mergeChangelogConflict(text)).toBeNull()
  })
})
