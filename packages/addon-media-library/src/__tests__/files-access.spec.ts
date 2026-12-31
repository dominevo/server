import type { CapCaller } from '@dominevo/types'
import { mediaLibraryCapability } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { personAdmin } from '../files/provider.js'
import { EPISODE_1, type FilesRig, filesRig } from './files-rig.js'

const METHODS = [
  'getTitleFiles',
  'previewFileBin',
  'binFiles',
  'listBin',
  'restoreBinEntry',
  'emptyBin',
  'setBinKeepDays',
  'listFileHistory',
] as const

const REFUSED: ReadonlyArray<readonly [string, CapCaller]> = [
  ['a regular person', { userId: 'viewer', isAdmin: false, interactive: true }],
  ['a phone credential', { userId: 'admin', isAdmin: true, deviceBinding: 4 }],
  ['a token', { userId: 'admin', isAdmin: true }],
  ['a share link', { userId: 'admin', isAdmin: true, shareView: true }],
]

describe('who may manage files', () => {
  let rig: FilesRig
  beforeEach(async () => {
    rig = await filesRig()
  })
  afterEach(() => rig.close())

  it('declares every method for administrators only', () => {
    for (const name of METHODS) {
      const declared = mediaLibraryCapability.methods[name]
      expect([name, declared.auth, declared.role, declared.caller]).toEqual([
        name,
        'admin',
        'admin',
        'required',
      ])
    }
  })

  it('refuses a call that carries no caller', () => {
    expect(() => personAdmin(undefined)).toThrow('forbidden')
  })

  it.each(REFUSED)('refuses %s on every method, and nothing moves', async (_who, caller) => {
    const series = await rig.item('series')
    const { provider } = rig.service()
    const itemId = series.id

    const sent = { caller }
    const calls = [
      () => provider.getTitleFiles({ itemId, ...sent }),
      () => provider.previewFileBin({ itemId, ...sent }),
      () => provider.binFiles({ itemId, stopFetching: false, ...sent }),
      () => provider.listBin({ ...sent }),
      () => provider.restoreBinEntry({ entryId: 'any', ...sent }),
      () => provider.emptyBin({ ...sent }),
      () => provider.setBinKeepDays({ days: 1, ...sent }),
      () => provider.listFileHistory({ ...sent }),
    ]
    expect(calls).toHaveLength(METHODS.length)
    for (const call of calls) await expect(call()).rejects.toThrow('forbidden')
    expect(rig.has(EPISODE_1)).toBe(true)
    expect(rig.settings.keepDays).toBe(30)
  })
})
