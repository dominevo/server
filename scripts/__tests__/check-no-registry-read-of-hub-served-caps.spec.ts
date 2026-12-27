import { CapabilityRegistry } from '@dominevo/server/system'
import { describe, expect, it } from 'vitest'
import { HUB_SERVICE_CAP_NAMES } from '../../server/backend/src/api/trpc/server-provided-caps.js'
import {
  findRegistryReadsOfHubServedCaps,
  PROVIDER_READS,
  scannedFiles,
} from '../check-no-registry-read-of-hub-served-caps'

const reads = (text: string): readonly string[] =>
  findRegistryReadsOfHubServedCaps('a.ts', text).map((v) => `${v.line} ${v.method} ${v.capName}`)

describe('check-no-registry-read-of-hub-served-caps', () => {
  it.each(HUB_SERVICE_CAP_NAMES)('refuses a read of %s', (name) => {
    expect(reads(`registry.getSingleton('${name}')`)).toEqual([`1 getSingleton ${name}`])
  })

  it('sees through type arguments, optional calls, line breaks and every kind of literal', () => {
    expect(
      reads(
        [
          "const port = { nodes: () => registry.getSingleton<INodesProvider>('nodes') ?? null }",
          'app.registry',
          '  ?.getProvidersByNode<',
          '    X',
          '  >(',
          '    `addons`,',
          '  )',
          'registry.waitForProvider("system", 5)',
        ].join('\n'),
      ),
    ).toEqual(['1 getSingleton nodes', '3 getProvidersByNode addons', '8 waitForProvider system'])
  })

  it('leaves alone what an addon serves, a definition, a comment and another object', () => {
    expect(
      reads(
        [
          "registry.getSingleton('storage')",
          "registry.getDefinition('nodes')",
          "// registry.getSingleton('nodes')",
          "names.has('nodes')",
          "moleculer.callCapabilityOnNode('hub', 'nodes', 'topology', undefined)",
        ].join('\n'),
      ),
    ).toEqual([])
  })

  it('every read it knows is a method of the registry', () => {
    for (const method of PROVIDER_READS) {
      expect(typeof Reflect.get(CapabilityRegistry.prototype, method), method).toBe('function')
    }
  })

  it('reads the wiring of the hub, and neither the specs nor the generated mounts', () => {
    const files = scannedFiles()
    expect(files).toContain('server/backend/src/main.ts')
    expect(files.filter((f) => /__tests__|\.spec\.|generated-cap-mounts/.test(f))).toEqual([])
  })
})
