import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { AddonDataFolderSchema, type AddonDeclaration } from '@dominevo/types'
import { ServiceBroker } from 'moleculer'
import { z } from 'zod'
import { afterEach, describe, expect, it } from 'vitest'
import { createAddonContext } from '../../../kernel/moleculer/addon-context-factory.js'

/** What the system backup archives: `<node>/addons-data/<addonId>`, minus the folders declared `never`. */
describe('where the artifact bytes live, and whether the backup takes them', () => {
  const dirs: string[] = []
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
  })

  it('the builtin context hands the store a dataDir inside addons-data/artifacts', async () => {
    const node = mkdtempSync(join(tmpdir(), 'artifacts-backup-'))
    dirs.push(node)
    const broker = new ServiceBroker({ nodeID: 'hub', transporter: 'Fake', logger: false })
    await broker.start()
    try {
      const declaration: AddonDeclaration = { id: 'artifacts', entry: './index.js' }
      const ctx = await createAddonContext(broker, declaration, node)
      mkdirSync(ctx.dataDir, { recursive: true })
      expect(ctx.dataDir).toBe(resolve(node, 'addons-data', 'artifacts'))
    } finally {
      await broker.stop()
    }
  })

  it('the manifest declares the bytes folder as always archived', () => {
    const Manifest = z.object({
      dominevo: z.object({
        addons: z.array(
          z.object({ id: z.string(), dataFolders: z.array(AddonDataFolderSchema).optional() }),
        ),
      }),
    })
    const manifest = Manifest.parse(
      JSON.parse(readFileSync(new URL('../../../../package.json', import.meta.url), 'utf8')),
    )
    const entry = manifest.dominevo.addons.find((candidate) => candidate.id === 'artifacts')
    expect(entry?.dataFolders).toEqual([
      { path: 'bytes', policy: 'always', label: expect.any(String) },
    ])
  })
})
