import { describe, expect, it } from 'vitest'
import { findCamstack } from '../check-no-camstack'

const file = (rel: string, content: string) => ({ rel, content })

describe('check-no-camstack', () => {
  it('flags the name in any casing, in a line', () => {
    const f = findCamstack([
      file('a.ts', "const db = 'camstack.db'"),
      file('b.ts', 'class CamstackError {}'),
      file('c.ts', 'const X = CAMSTACK'),
    ])
    expect(f.map((x) => `${x.file}:${x.line}`)).toEqual(['a.ts:1', 'b.ts:1', 'c.ts:1'])
  })

  it('flags a file name', () => {
    const f = findCamstack([file('scripts/camstack-install.sh', '')])
    expect(f).toEqual([{ file: 'scripts/camstack-install.sh', line: 0, text: '(file name)' }])
  })

  it('allows history, tooling and the rename scripts', () => {
    expect(
      findCamstack([
        file('docs/decisions/adr-1.md', 'camstack'),
        file('packages/types/CHANGELOG.md', 'camstack.db renamed'),
        file('scripts/rename/LAYER2.md', 'camstack'),
        file('.claude/skills/camstack-x/SKILL.md', 'camstack'),
        file('.gitmodules', '[submodule "camstack"]'),
        file('camstack', ''),
      ]),
    ).toEqual([])
  })

  it('allows the viewer submodule path and the external app domain, not the product', () => {
    expect(
      findCamstack([
        file(
          'docs/x.md',
          'see `camstack/src/data/use-me.ts` and https://camstack.zentik.app/connect',
        ),
        file('docs/y.md', 'submodule update --init camstack; cd camstack && npm i'),
      ]),
    ).toEqual([])
    expect(
      findCamstack([file('docs/z.md', '`/viewer/camstack/` and camstack/${key}/motion')]),
    ).toHaveLength(1)
  })
})
