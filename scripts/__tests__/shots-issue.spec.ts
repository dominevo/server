import { describe, expect, it } from 'vitest'
import {
  actionsFor,
  blobUrl,
  commentBody,
  foreignFiles,
  commitMessage,
  parseIssueArgs,
  resolveDesignDir,
  shotsArgv,
  targetDir,
  type IssueArgs,
} from '../ui/lib/shots-issue.js'

function args(argv: string[]): IssueArgs {
  const a = parseIssueArgs(argv)
  if (typeof a === 'string') throw new Error(a)
  return a
}

const FILES = [
  'system-access--desktop-dark.png',
  'system-access--phone-dark.png',
  'system-access--desktop-light.png',
  'system-access--phone-light.png',
  'report.md',
]

describe('parseIssueArgs', () => {
  it('needs an issue number and a label', () => {
    expect(parseIssueArgs(['--label', 'x'])).toMatch(/issue number/)
    expect(parseIssueArgs(['12'])).toMatch(/--label/)
    expect(parseIssueArgs(['12', '--label', '../x'])).toMatch(/plain name/)
  })
  it('keeps ui:shots args as they are and refuses --out', () => {
    expect(
      args(['12', '--label', 'baseline', '--route', '/a', '--fixtures', 'access']).passthrough,
    ).toEqual(['--route', '/a', '--fixtures', 'access'])
    expect(parseIssueArgs(['12', '--label', 'x', '--out', '/tmp'])).toMatch(/--out/)
  })
})

describe('pictures of a real hub', () => {
  it.each([
    ['--live'],
    ['--hub', 'https://hub.example'],
    ['--hub=https://hub.example'],
  ])('are refused: %s', (...flags) => {
    expect(parseIssueArgs(['12', '--label', 'final', ...flags])).toMatch(/made-up data/)
  })
})

describe('flag gating', () => {
  it('only writes files unless a flag asks for more', () => {
    expect(actionsFor(args(['12', '--label', 'baseline']))).toEqual({
      commit: false,
      push: false,
      comment: false,
    })
    expect(actionsFor(args(['12', '--label', 'baseline', '--commit']))).toMatchObject({
      commit: true,
      push: false,
    })
    expect(actionsFor(args(['12', '--label', 'baseline', '--comment']))).toMatchObject({
      commit: false,
      push: false,
      comment: true,
    })
  })
  it('--push implies --commit', () => {
    expect(actionsFor(args(['12', '--label', 'baseline', '--push']))).toMatchObject({
      commit: true,
      push: true,
    })
  })
})

describe('foreignFiles', () => {
  it('names what the tool did not produce, so a label directory is never wiped blind', () => {
    expect(foreignFiles(['a--desktop-dark.png', 'notes.md', 'figma-export.png'])).toEqual([
      'notes.md',
      'figma-export.png',
    ])
    expect(foreignFiles(['a--phone-light.png'])).toEqual([])
    expect(args(['1', '--label', 'a', '--replace']).replace).toBe(true)
  })
})

describe('settings come from flag, then config, then an error naming the setup', () => {
  it('design dir', () => {
    expect(
      resolveDesignDir(args(['1', '--label', 'a', '--design-dir', '/flag']), {
        designDir: '/cfg',
      }),
    ).toEqual({ ok: true, value: '/flag' })
    expect(resolveDesignDir(args(['1', '--label', 'a']), { designDir: '/cfg' })).toEqual({
      ok: true,
      value: '/cfg',
    })
    const r = resolveDesignDir(args(['1', '--label', 'a']), {})
    expect(r.ok ? '' : r.error).toContain('design:setup')
  })
  it('the viewports default from the config', () => {
    const plain = args(['1', '--label', 'a', '--route', '/r'])
    expect(shotsArgv(plain, { defaultViewports: ['1280x720'] }, '/o')).toEqual(
      expect.arrayContaining(['--viewport', '1280x720']),
    )
    expect(
      shotsArgv(
        args(['1', '--label', 'a', '--viewport', '320x640']),
        { defaultViewports: ['1280x720'] },
        '/o',
      ),
    ).not.toContain('1280x720')
  })
})

describe('layout and body', () => {
  it('lands under design/<issue>/<label>/ of the design clone', () => {
    expect(targetDir('/p', 12, 'baseline')).toBe('/p/design/12/baseline')
    expect(commitMessage(12, 'baseline')).toContain('(#12)')
  })
  it('embeds repo-relative blob URLs, desktop and phone side by side per theme', () => {
    expect(blobUrl(12, 'baseline', 'system-access--desktop-dark.png')).toBe(
      'https://github.com/dominevo/design/blob/main/design/12/baseline/system-access--desktop-dark.png?raw=true',
    )
    const body = commentBody(12, 'baseline', FILES)
    expect(body).toContain('| desktop | phone |')
    const darkRow = body.split('\n').find((l) => l.includes('desktop-dark.png'))
    expect(darkRow).toContain('phone-dark.png')
    expect(body.indexOf('**dark**')).toBeLessThan(body.indexOf('**light**'))
    expect(body).not.toContain('report.md')
  })
})
