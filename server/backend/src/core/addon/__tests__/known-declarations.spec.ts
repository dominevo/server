/**
 * An addon whose code did not load on the hub is still an addon the hub knows: its manifest was
 * read. An agent that runs it keeps speaking for it, or its secrets and its cameras would go with
 * an import error on another machine (planning#1626, D1267).
 *
 * Disarm: leave `listLoadFailures()` out of `knownDeclarations` and the first case fails.
 */
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import type { AddonDeclaration, IScopedLogger } from '@dominevo/types'
import { AddonLoader, HubNodeRegistry } from '@dominevo/server/system'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { agentStampRefusal, hubAddonPlacements } from '../../moleculer/agent-caller-stamp.js'
import { AddonRegistryService } from '../addon-registry.service.js'

const ADDON_ID = 'broken-here'

const logger: IScopedLogger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => logger,
  withTags: () => logger,
}

let root: string
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'known-declarations-'))
})
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true })
})

function writePackage(code: string, capabilities: readonly string[]): void {
  const dir = path.join(root, '@dominevo', 'addon-broken-here')
  fs.mkdirSync(path.join(dir, 'dist'), { recursive: true })
  fs.writeFileSync(
    path.join(dir, 'package.json'),
    JSON.stringify({
      name: '@dominevo/addon-broken-here',
      version: '1.0.0',
      dominevo: {
        addons: [
          {
            id: ADDON_ID,
            name: 'Broken here',
            entry: 'dist/index.js',
            execution: { placement: 'any-node' },
            capabilities,
          },
        ],
      },
    }),
  )
  fs.writeFileSync(path.join(dir, 'dist', 'index.js'), code)
}

async function declarationsOnTheHub(): Promise<readonly AddonDeclaration[]> {
  const registry = new AddonRegistryService(
    { createLogger: () => logger } as never,
    { emit: () => undefined, subscribe: () => () => undefined } as never,
    { get: () => undefined } as never,
    {} as never,
    { setRegistry: () => undefined } as never,
    { broker: {}, childRegistry: {}, setRunnerIdResolver: () => undefined } as never,
    {} as never,
  )
  const loader: unknown = Reflect.get(registry, 'addonLoader')
  if (!(loader instanceof AddonLoader)) throw new Error('the registry has no addon loader')
  await loader.loadFromDirectory(root)
  return Reflect.get(registry, 'knownDeclarations').call(registry)
}

describe('the manifests the hub knows', () => {
  it('an addon that failed to load on the hub still speaks for itself on an agent', async () => {
    writePackage("throw new Error('no native module on this machine')\n", ['ptz'])
    const declarations = await declarationsOnTheHub()
    expect(declarations.map(({ id }) => id)).toEqual([ADDON_ID])

    const nodes = new HubNodeRegistry()
    nodes.registerNode({
      nodeId: 'agent-1',
      addons: [{ addonId: ADDON_ID, capabilities: ['ptz'] }],
    })
    const placements = hubAddonPlacements(declarations)
    expect(agentStampRefusal(nodes, placements, 'agent-1', ADDON_ID)).toBeNull()
    expect(placements.find(({ addonId }) => addonId === ADDON_ID)?.capabilities).toEqual(['ptz'])
  })

  it('an addon that loads is listed once', async () => {
    writePackage('module.exports = class { initialize() {} }\n', ['ptz'])
    expect((await declarationsOnTheHub()).map(({ id }) => id)).toEqual([ADDON_ID])
  })
})
