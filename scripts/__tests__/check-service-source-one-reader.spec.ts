import { describe, expect, it } from 'vitest'
import {
  collectSourceFiles,
  DOOR,
  readsServiceSource,
  serviceSourceFailures,
} from '../service-source-reader-guard.ts'

const door = { path: `${DOOR}service-sources.ts`, code: "const CAP = 'service-source'" }

describe('check-service-source-one-reader', () => {
  it('the tree has one reader', () => {
    expect(serviceSourceFailures(collectSourceFiles())).toEqual([])
  })

  it.each([
    ["registry.getCollectionEntries('service-source')"],
    ['await ctx.api.serviceSource.read.query({})'],
    ['await ctx.api\n  .serviceSource\n  .read.query({})'],
  ])('finds a second reader: %s', (code) => {
    const failures = serviceSourceFailures([door, { path: 'packages/addon-x/src/a.ts', code }])
    expect(failures).toHaveLength(1)
    expect(failures[0]).toContain('packages/addon-x/src/a.ts')
  })

  it('offering a service is not reading one', () => {
    const code = 'registerProvider(serviceSourceCapability, serviceSource(weather, handlers))'
    expect(readsServiceSource(code)).toBe(false)
    expect(readsServiceSource("// see 'service-source'\nconst a = 1")).toBe(false)
  })

  it('waiting for a source to come up is not reading one, and excuses no read beside it', () => {
    const waits = "ctx.onCapabilityStateChange('service-source', { type: 'node', nodeId }, onState)"
    expect(readsServiceSource(waits)).toBe(false)
    expect(readsServiceSource(`${waits}\nregistry.getCollection('service-source')`)).toBe(true)
    expect(readsServiceSource(`${waits}\napi.serviceSource.read.query(input)`)).toBe(true)
    expect(readsServiceSource("const cap = 'service-source'\nonCapabilityStateChange(cap)")).toBe(
      true,
    )
  })

  it('the list of refused calls names it and reads nothing', () => {
    const list =
      "export const DOOR_ONLY_CAPABILITIES: readonly string[] = [\n  'service-source',\n]"
    expect(readsServiceSource(list)).toBe(false)
    expect(readsServiceSource(`${list}\nregistry.getCollection('service-source')`)).toBe(true)
  })

  it('says so when the door is gone', () => {
    expect(serviceSourceFailures([])).toHaveLength(1)
  })
})
