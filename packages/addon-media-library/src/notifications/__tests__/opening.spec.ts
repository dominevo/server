import { describe, expect, it } from 'vitest'
import { buildApp } from '../../app-source.js'
import { initialStateFor, landingPath, linkedSection } from '../../rn-app/media-routes.js'

const link = (id: string): string => `/?target=${encodeURIComponent(`item:${id}`)}`

describe('the open button of a notification', () => {
  it('the app takes the target the raise carries', () => {
    expect(buildApp(null).acceptsTargets).toEqual(['item', 'folder', 'home'])
  })

  it.each([
    ['folder:s:ab12', 'Series'],
    ['arr-movies:m:7', 'Movie'],
    ['folder:a:x', 'Album'],
  ])('%s opens its own page over Home', (id, name) => {
    const path = landingPath(link(id))
    expect(initialStateFor(path).routes.map((r) => r.name)).toEqual(['Browse', name])
    expect(linkedSection(path)).not.toBeNull()
  })

  it('the end of a move opens the title’s Folder page, Back to Home', () => {
    const path = landingPath(`/?target=${encodeURIComponent('folder:folder:s:ab12')}`)
    expect(path).toBe('/files/folder%3As%3Aab12/folder')
    expect(initialStateFor(path).routes.map((r) => r.name)).toEqual(['Browse', 'Folder'])
  })

  it('a notification about no single page opens the app at Home', () => {
    const path = landingPath('/?target=home%3Amedia')
    expect(initialStateFor(path).routes.map((r) => r.name)).toEqual(['Browse'])
  })

  it('anything else stays the path it was', () => {
    for (const path of ['/', '/series/s1?season=2', '/?target=day:2026', link('../x')]) {
      expect(landingPath(path)).toBe(path)
    }
  })
})
