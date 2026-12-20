import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { classifyPath, isSubtreeScoped } from '../location-class-paths.js'
import { findLocalDirectoryOccupancy } from '../location-occupancy.js'

/**
 * The `artifacts` class is shared by tenants that live side by side under one root (the artifact
 * store's `<deviceId>/store/`, the notification shelf's `nc-artifacts/`, the recorder's
 * `exports/`, the enrolled gallery, the tracking tapes). It must stay UNSCOPED: registering one
 * tenant's subtree would make every other tenant "foreign", and a repoint or a drain would then
 * leave their files behind on the old disk (planning#1404, D327).
 */
describe('the artifacts storage class', () => {
  it('owns its whole root, store/ and every other tenant alike', () => {
    expect(isSubtreeScoped('artifacts')).toBe(false)
    for (const path of ['12/store/art_x', '12/nc-artifacts/a.png', '12/exports/clip.mp4', 'gallery/f.jpg']) {
      expect(classifyPath('artifacts', path)).toBe('own')
    }
  })

  it('counts a stored body as occupancy', async () => {
    const root = await mkdtemp(join(tmpdir(), 'artifacts-occupancy-'))
    try {
      expect((await findLocalDirectoryOccupancy({ type: 'artifacts', basePath: root })).state).toBe('empty')
      await mkdir(join(root, '12', 'store'), { recursive: true })
      await writeFile(join(root, '12', 'store', 'art_x'), 'x')
      expect((await findLocalDirectoryOccupancy({ type: 'artifacts', basePath: root })).state).toBe('occupied')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})
