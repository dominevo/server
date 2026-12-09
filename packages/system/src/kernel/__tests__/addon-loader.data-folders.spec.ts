import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { AddonLoader } from '../addon-loader.js'

describe('AddonLoader and an addon manifest `dataFolders`', () => {
  let root = ''
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

  function install(name: string, dataFolders: unknown): void {
    const dir = path.join(root, '@dominevo', name)
    fs.mkdirSync(path.join(dir, 'dist'), { recursive: true })
    fs.writeFileSync(
      path.join(dir, 'package.json'),
      JSON.stringify({
        name: `@dominevo/${name}`,
        version: '1.0.0',
        dominevo: { addons: [{ id: name, entry: './dist/index.mjs', dataFolders }] },
      }),
    )
    fs.writeFileSync(
      path.join(dir, 'dist', 'index.mjs'),
      'export class Addon { async initialize() {} async shutdown() {} }\n',
    )
  }

  it('lists the declared folders of a loaded addon and refuses a bad path with its reason', async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'datafolders-'))
    install('good', [{ path: 'cache', policy: 'never', label: 'Cache' }])
    install('evil', [{ path: '../good/cache', policy: 'never', label: 'Cache' }])
    install('plain', undefined)
    const loader = new AddonLoader()
    await loader.loadFromDirectory(root)
    expect(loader.listBackupDataFolders()).toEqual([
      { addonId: 'good', folders: [{ path: 'cache', policy: 'never', label: 'Cache' }] },
    ])
    const failure = loader.listLoadFailures().find((f) => f.addonId === 'evil')
    expect(failure?.error.message).toMatch(/evil.*dataFolders.*inside the addon's own data dir/)
  })
})
