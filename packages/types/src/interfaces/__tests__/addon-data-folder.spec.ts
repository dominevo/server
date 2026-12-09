import { describe, it, expect } from 'vitest'
import {
  AddonDataFolderSchema,
  validateAddonDataFolders,
  backupFolderPrefix,
} from '../addon-data-folder.js'

describe('AddonDataFolderSchema', () => {
  it('parses path + policy + label', () => {
    expect(
      AddonDataFolderSchema.parse({ path: 'trickplay', policy: 'never', label: 'Trickplay' }),
    ).toEqual({ path: 'trickplay', policy: 'never', label: 'Trickplay' })
  })
  it('refuses an unknown policy', () => {
    expect(
      AddonDataFolderSchema.safeParse({ path: 'a', policy: 'sometimes', label: 'A' }).success,
    ).toBe(false)
  })
})

describe('validateAddonDataFolders', () => {
  const ok = { policy: 'never', label: 'X' } as const
  it('returns nested relative paths normalised', () => {
    expect(validateAddonDataFolders('media-library', [{ ...ok, path: 'a/b/' }])[0]?.path).toBe(
      'a/b',
    )
  })
  it.each([
    '../x',
    'a/../../x',
    '/etc',
    'C:\\x',
    '..',
    '.',
    '',
    'a/../..',
    'a\0b',
  ])('refuses path %j', (p) => {
    expect(() => validateAddonDataFolders('media-library', [{ ...ok, path: p }])).toThrow(
      /media-library/,
    )
  })
  it('refuses an addon id that is not a plain directory name', () => {
    expect(() => validateAddonDataFolders('../other', [{ ...ok, path: 'a' }])).toThrow()
  })
  it('refuses a duplicate path', () => {
    expect(() =>
      validateAddonDataFolders('x', [
        { ...ok, path: 'a' },
        { ...ok, path: 'a/' },
      ]),
    ).toThrow(/duplicate/)
  })
  it('refuses a non-array declaration with a clear error', () => {
    expect(() => validateAddonDataFolders('x', 'builder')).toThrow(/dataFolders/)
  })
})

describe('backupFolderPrefix', () => {
  it('anchors the folder under the addon own data dir', () => {
    expect(backupFolderPrefix('media-library', 'trickplay')).toBe(
      'addons-data/media-library/trickplay',
    )
  })
})
