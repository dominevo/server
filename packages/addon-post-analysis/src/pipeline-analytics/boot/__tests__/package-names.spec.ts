/** The names update messages list packages under (planning#1678). */
import { describe, expect, it } from 'vitest'
import { type PackageNameReads, readPackageNames } from '../package-names.js'

const reads = (over: Partial<PackageNameReads> = {}): PackageNameReads => ({
  hubPackages: async () => [
    { packageName: '@example/addon-cameras', packageDisplayName: 'Cameras' },
    { packageName: '@example/addon-nameless' },
  ],
  nodes: async () => [
    { id: 'hub', isHub: true, isOnline: true },
    { id: 'agent-a', isHub: false, isOnline: true },
    { id: 'agent-b', isHub: false, isOnline: false },
  ],
  nodeAddons: async (nodeId) =>
    nodeId === 'agent-a'
      ? [
          { packageName: '@example/addon-agent-ui', packageDisplayName: 'Agent UI' },
          { packageName: '@example/addon-cameras', packageDisplayName: 'Old name' },
        ]
      : Promise.reject(new Error(`${nodeId} was asked`)),
  ...over,
})

describe('the names of installed packages', () => {
  it('include the ones only a connected agent has, the hub deciding for its own', async () => {
    expect(await readPackageNames(reads())).toEqual({
      names: new Map([
        ['@example/addon-agent-ui', 'Agent UI'],
        ['@example/addon-cameras', 'Cameras'],
      ]),
      complete: false,
    })
  })

  it('are the ones of the hub when an agent or the node list does not answer', async () => {
    const names = new Map([['@example/addon-cameras', 'Cameras']])
    const refuse = (): Promise<never> => Promise.reject(new Error('no answer'))
    expect((await readPackageNames(reads({ nodeAddons: refuse }))).names).toEqual(names)
    expect((await readPackageNames(reads({ nodes: refuse }))).names).toEqual(names)
  })
})
