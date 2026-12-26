import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const FOLDER = fileURLToPath(new URL('../', import.meta.url))

describe('the media protocol runs in a page and in Node alike', () => {
  const files = readdirSync(FOLDER).filter((name) => name.endsWith('.ts'))

  it('looks at the real files', () => {
    expect(files).toContain('header.ts')
    expect(files.length).toBeGreaterThan(8)
  })

  it.each(files)('%s names no API of only one of them', (name) => {
    const code = readFileSync(`${FOLDER}${name}`, 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/.*$/gm, '')
    expect(code).not.toMatch(
      /\b(Buffer|process|require|window|document|navigator|Blob|WebSocket|RTC\w+|TextEncoder|TextDecoder|atob|btoa)\b|node:/,
    )
  })
})
