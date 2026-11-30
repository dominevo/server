import { describe, expect, it } from 'vitest'
import { freshTranslations } from '../catalog-freshness.js'
import { sourceHash } from '../source-hash.js'

const EN = { a: 'Turn on', b: 'Turn off', c: 'Dim' }

describe('freshTranslations', () => {
  it('keeps a translation whose recorded hash is the hash of the English text', () => {
    const out = freshTranslations(EN, { a: 'Accendi' }, { a: sourceHash('Turn on') })
    expect(out.kept).toEqual({ a: 'Accendi' })
    expect(out.dropped).toEqual([])
  })

  it('drops a stale translation: the English changed after it was translated', () => {
    const out = freshTranslations(EN, { a: 'Accendi' }, { a: sourceHash('Switch on') })
    expect(out.kept).toEqual({})
    expect(out.dropped).toEqual([{ key: 'a', reason: 'stale' }])
  })

  it('drops a translation with no sources entry', () => {
    const out = freshTranslations(EN, { a: 'Accendi' }, {})
    expect(out.kept).toEqual({})
    expect(out.dropped).toEqual([{ key: 'a', reason: 'no-source' }])
  })

  it('drops an orphan key the English file no longer has', () => {
    const out = freshTranslations(EN, { gone: 'Via' }, { gone: sourceHash('Gone') })
    expect(out.kept).toEqual({})
    expect(out.dropped).toEqual([{ key: 'gone', reason: 'orphan' }])
  })
})
