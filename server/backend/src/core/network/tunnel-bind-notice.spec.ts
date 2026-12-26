import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { tunnelBindNotice } from './tunnel-bind-notice.js'

describe('tunnelBindNotice', () => {
  it.each([
    '0.0.0.0',
    '::',
    '*',
    '',
    '127.0.0.1',
    '::1',
    'localhost',
  ])('says nothing for a wildcard or loopback bind: "%s"', (host) => {
    expect(tunnelBindNotice(host)).toBeNull()
  })

  it.each([
    '192.168.1.9',
    '100.64.1.2',
    '2001:db8::9',
    'hub.example.com',
  ])('names the address, 127.0.0.1 and the variable to unset: %s', (host) => {
    const notice = tunnelBindNotice(host)
    expect(notice).toContain(`listens only on ${host}`)
    expect(notice).toContain('127.0.0.1')
    expect(notice).toContain('Unset DOMINEVO_HOST')
  })
})

describe('main.ts wiring', () => {
  it('warns once, with the configured host, after it listens', () => {
    const main = readFileSync(fileURLToPath(new URL('../../main.ts', import.meta.url)), 'utf8')
    expect(main.match(/tunnelBindNotice\(/g)).toHaveLength(1)
    const asked = main.indexOf('\n  const bindNotice = tunnelBindNotice(host)\n')
    expect(asked).toBeGreaterThan(main.indexOf('await app.listen('))
    expect(main.slice(asked)).toMatch(
      /^\n.*\n {2}if \(bindNotice !== null\) logger\.warn\(bindNotice/,
    )
  })
})
