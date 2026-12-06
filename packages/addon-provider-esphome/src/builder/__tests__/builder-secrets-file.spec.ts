import { mkdtempSync, rmSync, statSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { removeSecretsFile, writeSecretsFile } from '../builder-secrets-file.js'

describe('secrets.yaml', () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'esp-secrets-'))
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('is written owner-only even under a permissive umask', () => {
    const previous = process.umask(0o000)
    try {
      writeSecretsFile(dir, 'wifi_password: hunter2\n')
    } finally {
      process.umask(previous)
    }
    const file = join(dir, 'secrets.yaml')
    expect(statSync(file).mode & 0o777).toBe(0o600)
    expect(readFileSync(file, 'utf8')).toBe('wifi_password: hunter2\n')
  })

  it('is replaced owner-only when a looser file is already there', () => {
    writeSecretsFile(dir, 'a: 1\n')
    writeSecretsFile(dir, 'b: 2\n')
    expect(statSync(join(dir, 'secrets.yaml')).mode & 0o777).toBe(0o600)
    expect(readFileSync(join(dir, 'secrets.yaml'), 'utf8')).toBe('b: 2\n')
  })

  it('is removed, and removing nothing is not an error', () => {
    writeSecretsFile(dir, 'a: 1\n')
    removeSecretsFile(dir)
    expect(existsSync(join(dir, 'secrets.yaml'))).toBe(false)
    expect(() => removeSecretsFile(dir)).not.toThrow()
  })
})
