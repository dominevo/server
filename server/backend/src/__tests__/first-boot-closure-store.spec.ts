import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createFileFirstBootClosureStore } from '../first-boot-closure-store.js'

const dirs: string[] = []
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true })
})
const tmp = (): string => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'fbc-'))
  dirs.push(d)
  return d
}

describe('createFileFirstBootClosureStore', () => {
  it('round-trips and survives a new store instance (a restart)', () => {
    const d = tmp()
    createFileFirstBootClosureStore(d).write({ pending: true, attemptedTarget: '0.1.95' })
    expect(createFileFirstBootClosureStore(d).read()).toEqual({
      pending: true,
      attemptedTarget: '0.1.95',
    })
  })

  it('missing or corrupt reads as empty, never throws', () => {
    const d = tmp()
    expect(createFileFirstBootClosureStore(d).read()).toEqual({
      pending: false,
      attemptedTarget: null,
    })
    fs.writeFileSync(path.join(d, 'first-boot-closure.json'), '{nope')
    expect(createFileFirstBootClosureStore(d).read()).toEqual({
      pending: false,
      attemptedTarget: null,
    })
  })
})
