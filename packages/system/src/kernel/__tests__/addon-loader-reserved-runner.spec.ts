/** The automation host's runner is reserved (D1339): no other manifest may ask to share it. */
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { AddonLoader } from '../addon-loader.js'

describe('a manifest that asks for the automation host runner', () => {
  let root = ''
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

  function install(name: string, group: string): void {
    const dir = path.join(root, '@dominevo', name)
    fs.mkdirSync(path.join(dir, 'dist'), { recursive: true })
    fs.writeFileSync(
      path.join(dir, 'package.json'),
      JSON.stringify({
        name: `@dominevo/${name}`,
        version: '1.0.0',
        dominevo: { addons: [{ id: name, entry: './dist/index.mjs', execution: { group } }] },
      }),
    )
    fs.writeFileSync(
      path.join(dir, 'dist', 'index.mjs'),
      'export class Addon { async initialize() {} async shutdown() {} }\n',
    )
  }

  it('is refused with a named reason; the host itself is loaded', async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'reserved-runner-'))
    install('automation-host', 'automation-host')
    install('intruder', 'automation-host')
    install('neighbour', 'ml')
    const loader = new AddonLoader()
    await loader.loadFromDirectory(root)
    expect(
      loader.listLoadFailures().map((f) => [f.addonId, f.error.message.split(':')[0]]),
    ).toEqual([['intruder', 'reserved-runner']])
  })
})
