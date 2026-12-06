import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = join(__dirname, '..')

function tsxFiles(dir: string): readonly string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (name === '__tests__') return []
    if (statSync(path).isDirectory()) return tsxFiles(path)
    return name.endsWith('.tsx') ? [path] : []
  })
}

describe('rn-app JSX', () => {
  it('binds React in every file that uses JSX: the bundle is classic JSX', () => {
    const missing = tsxFiles(ROOT).filter((file) => {
      const src = readFileSync(file, 'utf8')
      const hasJsx = /<[A-Z][A-Za-z.]*[\s/>]|<\/|<>/.test(src)
      return hasJsx && !/^import (React\b|\* as React\b)/m.test(src)
    })
    expect(missing).toEqual([])
  })
})
