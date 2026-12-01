/**
 * What travels in the skill Lambda's zip. The bundle is the `lambda-template`
 * folder zipped flat with `*.js *.json` (its README); a file the code loads
 * by name that the glob does not match is a Lambda that fails on first request.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const DIR = fileURLToPath(new URL('../../lambda-template/', import.meta.url))
const ZIP_GLOBS = /zip -j [^\n]*?((?:\*\.\w+ ?)+)/

describe('the Lambda bundle', () => {
  it('zips every json file the code loads by name', () => {
    const readme = readFileSync(join(DIR, 'README.md'), 'utf8')
    const globs = ZIP_GLOBS.exec(readme)?.[1]?.trim().split(/\s+/) ?? []
    expect(globs).toContain('*.js')
    expect(globs).toContain('*.json')

    const jsFiles = readdirSync(DIR).filter((f) => f.endsWith('.js'))
    const required = jsFiles.flatMap((file) =>
      [...readFileSync(join(DIR, file), 'utf8').matchAll(/require\('\.\/([\w.-]+\.json)'\)/g)].map(
        (m) => m[1] ?? '',
      ),
    )
    expect(required.sort()).toEqual(['authorize-page.en.json', 'authorize-page.it.json'])
    const shipped = readdirSync(DIR).filter((f) => f.endsWith('.json'))
    for (const name of required) expect(shipped).toContain(name)
  })
})
