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

  it('says so when the door is gone', () => {
    expect(serviceSourceFailures([])).toHaveLength(1)
  })
})
