/**
 * Every addon that ships admin pages/widgets keeps its strings in
 * `packages/<addon>/src/i18n/{en,it}.json` (see ui-library `createAddonI18n`).
 * The promises the type system cannot keep live in `scripts/lib/addon-i18n-parity.ts`
 * (shared with `addon:gate`, which runs them on an addon in its own repository):
 *  - en and it carry the same keys, placeholders and inline tags;
 *  - a plural base has its `_other` form;
 *  - every key a component spells out as a literal exists in en.
 * A dynamic key (`t(\`status.${s}\`)`) is checked by the compiler against the
 * typed key union instead.
 */
import * as fs from 'node:fs'
import * as path from 'node:path'
import { describe, expect, it } from 'vitest'
import { parityProblems } from '../lib/addon-i18n-parity.ts'

const ROOT = path.resolve(import.meta.dirname, '..', '..')
const PACKAGES = path.join(ROOT, 'packages')

function addonDirs(): string[] {
  return fs
    .readdirSync(PACKAGES, { withFileTypes: true })
    .filter((e) => e.isDirectory() && e.name.startsWith('addon-') && e.name !== 'addon-admin-ui')
    .map((e) => path.join(PACKAGES, e.name))
    .filter((dir) => fs.existsSync(path.join(dir, 'src', 'i18n', 'en.json')))
}

describe('addon i18n bundles', () => {
  const dirs = addonDirs()

  it('finds the addons that ship bundles', () => {
    expect(dirs.length).toBeGreaterThan(0)
  })

  for (const dir of dirs) {
    describe(path.basename(dir), () => {
      const problems = parityProblems(path.join(dir, 'src', 'i18n'), path.join(dir, 'src'))
      it('has an it.json with the same keys', () => expect(problems.keys).toEqual([]))
      it('keeps placeholders and inline tags identical across languages', () =>
        expect(problems.drift).toEqual([]))
      it('gives every plural base its _other form', () => expect(problems.plural).toEqual([]))
      it('defines every key the components spell out', () => expect(problems.unknown).toEqual([]))
    })
  }
})
