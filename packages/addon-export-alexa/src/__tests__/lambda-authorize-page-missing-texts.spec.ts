/**
 * A Lambda bundle built without the page texts (a zip of `*.js` alone) must
 * not fail at cold start: the page answers a plain English error and logs the
 * cause once, the rest of the Lambda keeps serving.
 */
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const TEMPLATE = fileURLToPath(new URL('../../lambda-template/', import.meta.url))
const require = createRequire(import.meta.url)

interface Logged {
  readonly message: string
  readonly fields: unknown
}
interface PageResult {
  readonly statusCode: number
  readonly body: string
}
interface PageModule {
  handleAuthorizePage(
    event: { rawQueryString: string; headers: Record<string, string> },
    deps: {
      log: { warn(m: string): void; error(m: string, f?: unknown): void }
      env: Record<string, string>
    },
  ): Promise<PageResult>
}

function isPageModule(value: unknown): value is PageModule {
  return (
    typeof value === 'object' &&
    value !== null &&
    'handleAuthorizePage' in value &&
    typeof value.handleAuthorizePage === 'function'
  )
}

/** A copy of the template folder without the named files. */
function bundleWithout(omitted: readonly string[]): string {
  const dir = mkdtempSync(join(tmpdir(), 'lambda-bundle-'))
  mkdirSync(dir, { recursive: true })
  for (const f of readdirSync(TEMPLATE)) {
    if (!(f.endsWith('.js') || f.endsWith('.json')) || omitted.includes(f)) continue
    copyFileSync(join(TEMPLATE, f), join(dir, f))
  }
  return dir
}

function loadFrom(dir: string): PageModule {
  const loaded: unknown = require(join(dir, 'authorize-page.js'))
  if (!isPageModule(loaded)) throw new Error('no page API')
  return loaded
}

describe('the /authorize page with its texts missing from the bundle', () => {
  it('answers a plain English error and logs the cause once, without throwing at load', async () => {
    const errors: Logged[] = []
    const log = {
      warn: () => undefined,
      error: (message: string, fields?: unknown) => errors.push({ message, fields }),
    }
    const page = loadFrom(bundleWithout(['authorize-page.en.json', 'authorize-page.it.json']))
    const event = { rawQueryString: 'lang=it', headers: {} }
    const first = await page.handleAuthorizePage(event, { log, env: {} })
    const second = await page.handleAuthorizePage(event, { log, env: {} })
    expect(first.statusCode).toBe(503)
    expect(first.body).toContain('temporarily unavailable')
    expect(second.statusCode).toBe(503)
    expect(errors).toHaveLength(1)
    expect(JSON.stringify(errors[0]?.fields)).toContain('authorize-page.en.json')
  })

  it('falls back to the English texts when only the Italian file is missing', async () => {
    const errors: Logged[] = []
    const log = {
      warn: () => undefined,
      error: (message: string, fields?: unknown) => errors.push({ message, fields }),
    }
    const page = loadFrom(bundleWithout(['authorize-page.it.json']))
    const result = await page.handleAuthorizePage(
      { rawQueryString: 'lang=it', headers: {} },
      { log, env: {} },
    )
    expect(result.statusCode).toBe(200)
    expect(result.body).toContain('<html lang="en">')
    expect(errors).toHaveLength(1)
  })
})
