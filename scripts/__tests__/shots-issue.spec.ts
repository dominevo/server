import { describe, expect, it } from 'vitest'
import {
  actionsFor,
  blobUrl,
  commentBody,
  foreignFiles,
  commitMessage,
  parseIssueArgs,
  resolveLiveHub,
  resolvePlanningDir,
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
  it('planning dir', () => {
    expect(
      resolvePlanningDir(args(['1', '--label', 'a', '--planning-dir', '/flag']), {
        planningDir: '/cfg',
      }),
    ).toEqual({ ok: true, value: '/flag' })
    expect(resolvePlanningDir(args(['1', '--label', 'a']), { planningDir: '/cfg' })).toEqual({
      ok: true,
      value: '/cfg',
    })
    const r = resolvePlanningDir(args(['1', '--label', 'a']), {})
    expect(r.ok ? '' : r.error).toContain('design:setup')
  })
  it('the hub is used only for --live or --hub, and the viewports default from the config', () => {
    const plain = args(['1', '--label', 'a', '--route', '/r'])
    expect(resolveLiveHub(plain, { hubUrl: 'https://h:1' })).toBeNull()
    expect(shotsArgv(plain, { hubUrl: 'https://h:1' }, '/o')).not.toContain('--hub')
    const live = args(['1', '--label', 'a', '--live'])
    expect(shotsArgv(live, { hubUrl: 'https://h:1' }, '/o')).toContain('https://h:1')
    expect(resolveLiveHub(live, {})).toMatchObject({ ok: false })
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
  it('lands under design/<issue>/<label>/ of the planning clone', () => {
    expect(targetDir('/p', 12, 'baseline')).toBe('/p/design/12/baseline')
    expect(commitMessage(12, 'baseline')).toContain('planning#12')
  })
  it('embeds repo-relative blob URLs, desktop and phone side by side per theme', () => {
    expect(blobUrl(12, 'baseline', 'system-access--desktop-dark.png')).toBe(
      'https://github.com/dominevo/planning/blob/main/design/12/baseline/system-access--desktop-dark.png?raw=true',
    )
    const body = commentBody(12, 'baseline', FILES)
    expect(body).toContain('| desktop | phone |')
    const darkRow = body.split('\n').find((l) => l.includes('desktop-dark.png'))
    expect(darkRow).toContain('phone-dark.png')
    expect(body.indexOf('**dark**')).toBeLessThan(body.indexOf('**light**'))
    expect(body).not.toContain('report.md')
  })
})
