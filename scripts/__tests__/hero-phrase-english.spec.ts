/**
 * The English of the hero texts is read from the `heroPhrase('key', 'en')` calls
 * that author them (D1112): a call that cannot be catalogued, or two calls that
 * disagree on one key, are refused by name so the generated catalog is never
 * silently wrong.
 */
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { heroEnglishOf, heroEnglishOfDir } from '../lib/hero-phrase-english.ts'

const dirs: string[] = []

function heroDir(files: Readonly<Record<string, string>>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hero-phrases-'))
  dirs.push(dir)
  for (const [name, body] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), body)
  return dir
}

afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

describe('hero phrase English', () => {
  it('reads the key and the English of a literal call', () => {
    const one = heroEnglishOf('a.ts', "const t = heroPhrase('x.y', 'Hello {name}', { name })")
    expect(one.english).toEqual({ 'hero.x.y': 'Hello {name}' })
    expect(one.refused).toEqual([])
  })

  it('refuses a key that is not a literal, by file and line', () => {
    const one = heroEnglishOf('a.ts', "const k = 'x'\nconst t = heroPhrase(k, 'Hello')")
    expect(one.refused).toEqual(['a.ts:2'])
  })

  it('refuses English that is not a literal', () => {
    const one = heroEnglishOf('a.ts', "const t = heroPhrase('x.y', `Hello ${1}`)")
    expect(one.refused).toEqual(['a.ts:1'])
  })

  it('refuses one key with different English in the same file', () => {
    const one = heroEnglishOf('a.ts', "heroPhrase('k', 'One')\nheroPhrase('k', 'Two')")
    expect(one.refused).toEqual(['a.ts: hero.k is written twice with different English'])
  })

  it('refuses one key with different English across files', () => {
    const dir = heroDir({ 'a.ts': "heroPhrase('k', 'One')", 'b.ts': "heroPhrase('k', 'Two')" })
    expect(heroEnglishOfDir(dir).refused).toEqual([
      'b.ts: hero.k is written twice with different English',
    ])
  })

  it('accepts one key with the same English, in one file and across files', () => {
    const dir = heroDir({
      'a.ts': "heroPhrase('k', 'One')\nheroPhrase('k', 'One')",
      'b.ts': "heroPhrase('k', 'One')",
    })
    const found = heroEnglishOfDir(dir)
    expect(found.refused).toEqual([])
    expect(found.english['hero.k']).toBe('One')
  })

  it('always carries the language-neutral value text', () => {
    expect(heroEnglishOfDir(heroDir({})).english['hero.value']).toBe('{value}')
  })
})
