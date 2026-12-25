import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const source = (name: string): string => readFileSync(join(__dirname, '..', name), 'utf8')

/**
 * The address of a public plane holds its token (a film's stream, a signed link, a live playlist).
 * The web server's own logger would write every address, so the hub is built without one. Whoever
 * adds it must first redact those addresses (`loggablePath`).
 */
describe('the hub keeps no log of requests', () => {
  it('builds its web server with the TLS options and nothing else', () => {
    expect(source('main.ts')).toMatch(
      /const fastifyOpts: Record<string, unknown> = tlsOptions \? \{ https: tlsOptions \} : \{\}\n\s*const app = await bootManual\(\{ fastifyOpts \}\)/,
    )
    expect(source('manual-boot.ts')).toContain('Fastify(fastifyOpts)')
  })
})
