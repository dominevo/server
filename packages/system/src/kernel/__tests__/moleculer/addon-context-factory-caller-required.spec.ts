/**
 * Wiring: an addon's `ctx.api` chain starts with `callerRequiredLink` (planning#1148).
 * A `caller: 'required'` method called through it is refused by name before any transport;
 * with the link missing the call travels on and fails for another reason (no provider).
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ServiceBroker } from 'moleculer'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import type { AddonDeclaration } from '@dominevo/types'
import { createAddonContext } from '../../moleculer/addon-context-factory.js'

interface MediaLibraryApi {
  readonly mediaLibrary: {
    readonly getItem: { query(input: { id: string }): Promise<unknown> }
  }
}

describe('addon ctx.api caller-required wiring', () => {
  let broker: ServiceBroker
  let tmpDir: string

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ctx-caller-required-'))
  })

  afterEach(async () => {
    await broker.stop()
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  it('refuses a caller-required method by name, before any transport', async () => {
    broker = new ServiceBroker({ nodeID: 'agent', transporter: 'Fake', logger: false })
    await broker.start()
    const declaration: AddonDeclaration = { id: 'series-scraper', entry: './dist/index.js' }
    const ctx = await createAddonContext(broker, declaration, tmpDir)
    const api = ctx.api as unknown as MediaLibraryApi

    const failure: unknown = await api.mediaLibrary.getItem
      .query({ id: 'x' })
      .catch((e: unknown) => e)

    expect(failure).toBeInstanceOf(Error)
    expect(String(failure)).toContain('media-library.getItem needs a user session')
    expect(String(failure)).toContain('series-scraper')
  })
})
