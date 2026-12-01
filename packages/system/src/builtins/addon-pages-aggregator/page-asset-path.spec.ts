import { describe, it, expect } from 'vitest'
import { distRelativePath } from './page-asset-path.js'

describe('distRelativePath', () => {
  it('drops the dist/ root the static route already serves from', () => {
    expect(distRelativePath('dist/page.utilities.css')).toBe('page.utilities.css')
    expect(distRelativePath('./dist/css/page.css')).toBe('css/page.css')
  })

  it('refuses a path outside dist/ or one that climbs out of it', () => {
    expect(distRelativePath('src/page.css')).toBeNull()
    expect(distRelativePath('dist/../package.json')).toBeNull()
    expect(distRelativePath('dist/')).toBeNull()
  })
})
